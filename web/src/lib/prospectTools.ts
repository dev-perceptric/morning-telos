// Midas finds new leads: find_people and find_companies search MoltSets (moltsets.ts), a B2B database, for people
// and businesses outside the owner's list. A search only reads, so it needs no approval; Midas saves the good ones
// with save_lead, and every email to them still waits for the owner's OK. Each plan has a daily cap on searches
// (plans.ts leadSearches, 042_lead_search.sql). Copied from Omniscient's src/lib/scout/askLeads.ts, but the search
// runs at once and the list comes back to Midas instead of a plan card. Pure: deps come in (teamTools.ts wires them).
import type { ToolDef } from "./agentLoop.ts";
import { DEPARTMENTS, EMPLOYEE_RANGES, INDUSTRIES, plainMoltSetsError, REVENUE_RANGES, SENIORITIES, type CompanyHit, type Filters, type MoltSets, type PersonHit } from "./moltsets.ts";
import type { ToolSource } from "./toolRegistry.ts";

export type ProspectDeps = {
  /** The MoltSets client, or null when the server has no MOLTSETS_API_KEY. */
  client: MoltSets | null;
  /** Counts one search for today. False when the workspace's plan has used today's searches. */
  take: (workspaceId: string) => Promise<boolean>;
  /** Today's cap for the workspace's plan, to say in the message. */
  limit: (workspaceId: string) => Promise<number>;
  log?: (message: string) => void;
};

/** What the agent is told when lead search isn't turned on. */
export const NOT_SET_UP = "Finding new leads (Morning Telos hasn't turned on lead search yet)";
/** Rows Midas sees per search. */
export const ROWS_DEFAULT = 10;
const ROWS_MAX = 25;
const VALUES_MAX = 20;
const VALUE_MAX = 200;
const NAME_MAX = 120;

const arr = (items: Record<string, unknown>, description?: string) => ({ type: "array", items, ...(description ? { description } : {}) });
const text = { type: "string" };
const rows = { type: "integer", minimum: 1, maximum: ROWS_MAX, description: `How many to show, ${ROWS_DEFAULT} if left out.` };

/** The filters to send: string lists only, trimmed, deduped, empty ones left out. */
export function cleanFilters(input: Record<string, unknown>, allowed: readonly string[]): Filters {
  const out: Filters = {};
  allowed.forEach((k) => {
    const v = input[k];
    if (!Array.isArray(v)) return;
    const values = [...new Set(v.filter((x): x is string => typeof x === "string").map((x) => x.trim().slice(0, VALUE_MAX)).filter(Boolean))].slice(0, VALUES_MAX);
    if (values.length) out[k] = values;
  });
  return out;
}

const place = (h: { city: string | null; state: string | null; country: string | null }) => [h.city, h.state, h.country].filter(Boolean).join(", ");

export const personLine = (p: PersonHit) =>
  [
    p.name,
    p.title,
    [p.company.name, p.company.domain].filter(Boolean).join(", ") || null,
    p.company.size ? `${p.company.size} people` : null,
    place(p) || null,
    p.email ? `email ${p.email}` : "no email",
    p.linkedin,
  ]
    .filter(Boolean)
    .join(" | ");

export const companyLine = (c: CompanyHit) =>
  [c.name, c.domain, c.industry, c.employeeRange ? `${c.employeeRange} people` : null, c.revenueRange ? `revenue ${c.revenueRange}` : null, place(c) || null].filter(Boolean).join(" | ");

const PEOPLE_KEYS = ["title", "seniority", "department", "industry", "employee_range", "country", "state", "city", "company_domain", "exclude_company_domain"] as const;
const COMPANY_KEYS = ["industry", "employee_range", "revenue_range", "country", "state", "city", "exclude_domain"] as const;

const AFTER =
  "These are not leads yet. Pick the ones that fit the business, add each with save_lead (name, company, email, a note on why they fit, and a next step), then write to them with the follow-up-new-leads skill. Every email waits for the owner's OK. Never make up an email: leave it out when the list says no email.";

export function prospectTools(deps: ProspectDeps): ToolDef[] {
  /** Runs one capped search, or says why it can't. */
  async function search<T>(ws: string, run: (client: MoltSets) => Promise<{ rows: T[]; total: number }>): Promise<{ ok: true; rows: T[]; total: number } | { ok: false; content: string }> {
    if (!deps.client) return { ok: false, content: "Lead search isn't turned on yet. Tell the owner it's coming." };
    if (!(await deps.take(ws))) {
      const cap = await deps.limit(ws);
      return { ok: false, content: cap ? `You've run all ${cap} lead searches the plan allows today. Try again tomorrow, or the owner can move to a bigger plan on the Billing page.` : "The plan has ended, so lead search is off. The owner can pick a plan on the Billing page." };
    }
    try {
      return { ok: true, ...(await run(deps.client)) };
    } catch (e) {
      deps.log?.(`MoltSets search for workspace ${ws} failed: ${String((e as Error)?.message ?? e).slice(0, VALUE_MAX)}`);
      return { ok: false, content: plainMoltSetsError(e) };
    }
  }
  const count = (input: Record<string, unknown>) => Math.max(1, Math.min(Math.floor(Number(input.rows)) || ROWS_DEFAULT, ROWS_MAX));
  const listName = (input: Record<string, unknown>) => (typeof input.list_name === "string" ? input.list_name.trim().slice(0, NAME_MAX) : "");

  const people: ToolDef = {
    definition: {
      name: "find_people",
      description:
        "Search a B2B database (mostly the United States) for new people to sell to: people the business has never talked to, by job title, seniority, industry, company size and place. Use it when the owner asks for new leads, prospects or customers. Each search uses one of the plan's daily searches, so make the filters tight. Use exact values for the enum filters. It doesn't send anything.",
      input_schema: {
        type: "object",
        properties: {
          list_name: { type: "string", description: "A short name for this search, like 'Office managers at Austin dental clinics'." },
          title: arr(text, "Job titles, any of them, like 'Office Manager'."),
          seniority: arr({ type: "string", enum: [...SENIORITIES] }),
          department: arr({ type: "string", enum: [...DEPARTMENTS] }),
          industry: arr({ type: "string", enum: [...INDUSTRIES] }),
          employee_range: arr({ type: "string", enum: [...EMPLOYEE_RANGES] }, "Size of their company."),
          country: arr(text, "Full English names, like United States."),
          state: arr(text, "Full names, like Texas."),
          city: arr(text),
          company_domain: arr(text, "Only people at these company websites."),
          exclude_company_domain: arr(text, "Leave out these company websites, like the business's own."),
          rows,
        },
        additionalProperties: false,
      },
    },
    label: "Finding new leads",
    async run(input, ctx) {
      const filters = cleanFilters(input, PEOPLE_KEYS);
      if (!Object.keys(filters).length) return { content: "Add at least one filter, like a job title, an industry or a city.", isError: true };
      const r = await search(ctx.workspace.id, (c) => c.searchPeople(filters, count(input)));
      if (!r.ok) return { content: r.content, isError: true };
      if (!r.rows.length) return { content: "No one matches. Loosen a filter, like a wider place or more job titles." };
      const head = `${listName(input) || "New leads"}: ${r.rows.length} of ${r.total.toLocaleString("en-US")} matches.`;
      return { content: [head, ...r.rows.map((p, i) => `${i + 1}. ${personLine(p)}`), "", AFTER].join("\n") };
    },
  };

  const companies: ToolDef = {
    definition: {
      name: "find_companies",
      description:
        "Search a B2B database for new businesses to sell to, by industry, size, revenue and place. Use it when the owner asks which companies to go after, then find_people for the right person at each. Each search uses one of the plan's daily searches. It doesn't send anything.",
      input_schema: {
        type: "object",
        properties: {
          list_name: { type: "string" },
          industry: arr({ type: "string", enum: [...INDUSTRIES] }),
          employee_range: arr({ type: "string", enum: [...EMPLOYEE_RANGES] }),
          revenue_range: arr({ type: "string", enum: [...REVENUE_RANGES] }),
          country: arr(text),
          state: arr(text),
          city: arr(text),
          exclude_domain: arr(text, "Leave out these websites, like the business's own and its customers."),
          rows,
        },
        additionalProperties: false,
      },
    },
    label: "Finding new companies",
    async run(input, ctx) {
      const filters = cleanFilters(input, COMPANY_KEYS);
      if (!Object.keys(filters).length) return { content: "Add at least one filter, like an industry or a state.", isError: true };
      const r = await search(ctx.workspace.id, (c) => c.searchCompanies(filters, count(input)));
      if (!r.ok) return { content: r.content, isError: true };
      if (!r.rows.length) return { content: "No company matches. Loosen a filter." };
      const head = `${listName(input) || "New companies"}: ${r.rows.length} of ${r.total.toLocaleString("en-US")} matches.`;
      return { content: [head, ...r.rows.map((c, i) => `${i + 1}. ${companyLine(c)}`), "", "Use find_people with company_domain to find the right person at the ones that fit."].join("\n") };
    },
  };
  return [people, companies];
}

/** find_people and find_companies for Midas only. Without a key Midas is told lead search isn't on yet. */
export function prospectToolSource(deps: ProspectDeps): ToolSource {
  const tools = prospectTools(deps);
  return async (ctx) => {
    if (ctx.agent !== "sales") return { tools: [], missing: [] };
    return deps.client ? { tools, missing: [] } : { tools: [], missing: [NOT_SET_UP] };
  };
}
