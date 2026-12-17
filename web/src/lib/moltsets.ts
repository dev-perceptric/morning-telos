// MoltSets (developer.moltsets.com): a B2B database of people and companies. Midas searches it for new leads
// (prospectTools.ts). Every tool is POST https://api.moltsets.com/api/v1/tools/<name> with a bearer key. A miss is
// HTTP 200 with status "not_found" and costs nothing; errors come back as { error: { code, message } }.
// Copied from Omniscient's src/lib/enrichment/moltsets.ts and trimmed to the two searches. A hiccup (timeout, dropped
// connection, 5xx, the burst and concurrency guards) is tried again with growing waits. A fair-use 429 is not: its
// window resets in hours, so it's reported at once. No network in the pure helpers, so they're easy to test.

type Fetch = typeof fetch;

export const MOLTSETS_API = "https://api.moltsets.com/api/v1/tools";
/** Search pages are at most 25 rows. */
export const PAGE_MAX = 25;

// ---- Filter values, exactly as MoltSets takes them --------------------------------------------------------------

export const SENIORITIES = ["Intern", "Entry", "Senior", "Manager", "Director", "VP", "Head", "C Suite", "Owner", "Partner"] as const;
export const DEPARTMENTS = ["Operations", "Sales", "Information Technology", "Education", "Engineering", "Finance", "Medical & Health", "Marketing", "Human Resources", "Design", "Consulting", "Legal"] as const;
export const EMPLOYEE_RANGES = ["1-10", "11-20", "21-50", "51-200", "201-500", "501-1000", "1001-5000", "5001+"] as const;
export const REVENUE_RANGES = ["Below $500k", "$500k - $1M", "$1M - $5M", "$5M - $10M", "$10M - $20M", "$20M - $50M", "Above $50M"] as const;
export const INDUSTRIES = [
  "Professional and Business Services",
  "Information Technology",
  "Manufacturing",
  "Retail",
  "Health and Pharmaceuticals",
  "Creative Arts and Entertainment",
  "Construction",
  "Marketing & Advertising",
  "Finance and Banking",
  "Tourism and Hospitality",
  "Non-Profit and Social Services",
  "Food and Beverage",
  "Real Estate",
  "Education",
  "Transportation and Logistics",
  "Media and Publishing",
  "Energy",
  "Government and Public Administration",
  "Automotive",
  "Telecommunications",
  "Agriculture",
  "Utilities",
] as const;

export type Filters = Record<string, string[]>;

// ---- Rows, read loosely: anything unknown is ignored --------------------------------------------------------------

export type PersonHit = {
  key: string;
  name: string;
  title: string | null;
  seniority: string | null;
  city: string | null;
  state: string | null;
  country: string | null;
  linkedin: string | null;
  email: string | null;
  company: { name: string | null; domain: string | null; size: string | null; industry: string | null };
};

export type CompanyHit = {
  key: string;
  name: string;
  domain: string | null;
  industry: string | null;
  employeeRange: string | null;
  revenueRange: string | null;
  city: string | null;
  state: string | null;
  country: string | null;
};

const TEXT_MAX = 300;
const NAME_MAX = 200;
const PLACE_MAX = 100;
const EMAIL_MAX = 320;
const SHORT_MAX = 60;
const URL_MAX = 500;

// Runs of whitespace, to squeeze into one space: matches "a \n\t b" -> "a b".
// https://regex101.com/?regex=%5Cs%2B&testString=a%20%5Cn%5Ct%20b&flavor=javascript
const SPACES_RE = /\s+/g;
const s = (v: unknown, max = TEXT_MAX): string | null => {
  if (typeof v === "number") return String(v);
  if (typeof v !== "string") return null;
  const t = v.replace(SPACES_RE, " ").trim();
  return t ? t.slice(0, max) : null;
};
const obj = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const list = (v: unknown) => (Array.isArray(v) ? v : []);

// A LinkedIn profile path: accepts "https://www.linkedin.com/in/maria-lopez/" (slug "maria-lopez"), rejects "linkedin.com/company/acme".
// https://regex101.com/?regex=linkedin%5C.com%5C%2Fin%5C%2F(%5B%5E%2F%3F%23%5Cs%5D%2B)&testString=https%3A%2F%2Fwww.linkedin.com%2Fin%2Fmaria-lopez%2F&flags=i&flavor=javascript
const LINKEDIN_RE = /linkedin\.com\/in\/([^/?#\s]+)/i;
/** A LinkedIn profile address in one shape: https://www.linkedin.com/in/<slug>. */
export function linkedinUrl(v: unknown): string | null {
  const m = (s(v, URL_MAX) ?? "").match(LINKEDIN_RE);
  return m ? `https://www.linkedin.com/in/${decodeURIComponent(m[1]!).toLowerCase()}` : null;
}

// A scheme at the start: accepts "https://" in "https://acme.com", rejects "acme.com".
// https://regex101.com/?regex=%5E%5Ba-z%5D%2B%3A%5C%2F%5C%2F&testString=https%3A%2F%2Facme.com&flavor=javascript
const SCHEME_RE = /^[a-z]+:\/\//;
// "www." at the start: accepts "www.acme.com", rejects "acme.com".
// https://regex101.com/?regex=%5Ewww%5C.&testString=www.acme.com&flavor=javascript
const WWW_RE = /^www\./;
// Everything from the first path, query, hash or port: matches "/about?x=1" in "acme.com/about?x=1".
// https://regex101.com/?regex=%5B%2F%3F%23%3A%5D.*%24&testString=acme.com%2Fabout%3Fx%3D1&flavor=javascript
const AFTER_HOST_RE = /[/?#:].*$/;
// A host with at least one dot: accepts "acme.co.uk", rejects "localhost" and "acme..com".
// https://regex101.com/?regex=%5E%5Ba-z0-9-%5D%2B(%5C.%5Ba-z0-9-%5D%2B)%2B%24&testString=acme.co.uk%0Alocalhost&flags=gm&flavor=javascript
const HOST_RE = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;
// LinkedIn itself: accepts "linkedin.com" and "uk.linkedin.com", rejects "notlinkedin.com".
// https://regex101.com/?regex=(%5E%7C%5C.)linkedin%5C.com%24&testString=uk.linkedin.com%0Anotlinkedin.com&flags=gm&flavor=javascript
const LINKEDIN_HOST_RE = /(^|\.)linkedin\.com$/;
/** A website as a bare domain, like acme.com. */
export function bareDomain(v: unknown): string | null {
  const host = (s(v) ?? "").toLowerCase().replace(SCHEME_RE, "").replace(WWW_RE, "").replace(AFTER_HOST_RE, "");
  return HOST_RE.test(host) && !LINKEDIN_HOST_RE.test(host) ? host : null;
}

// An email with one @ and a dot after it: accepts "maria@lopez.com", rejects "maria@lopez" and "a b@c.com".
// https://regex101.com/?regex=%5E%5B%5E%40%5Cs%5D%2B%40%5B%5E%40%5Cs%5D%2B%5C.%5B%5E%40%5Cs%5D%2B%24&testString=maria%40lopez.com%0Amaria%40lopez&flags=gm&flavor=javascript
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export function readPerson(raw: unknown): PersonHit | null {
  const r = obj(raw);
  const c = obj(r.company);
  const name = s(r.full_name, NAME_MAX) ?? ([s(r.first_name, PLACE_MAX), s(r.last_name, PLACE_MAX)].filter(Boolean).join(" ") || null);
  const linkedin = linkedinUrl(r.linkedin_url);
  const key = s(r._id, NAME_MAX) ?? linkedin;
  if (!name || !key) return null;
  const email = s(r.business_email, EMAIL_MAX)?.toLowerCase() ?? null;
  return {
    key,
    name,
    title: s(r.title),
    seniority: s(r.seniority, SHORT_MAX),
    city: s(r.city, PLACE_MAX),
    state: s(r.state, PLACE_MAX),
    country: s(r.country, PLACE_MAX),
    linkedin,
    email: email && EMAIL_RE.test(email) ? email : null,
    company: {
      name: s(c.name, NAME_MAX),
      domain: bareDomain(c.domain) ?? bareDomain(c.website_url),
      size: s(c.size, SHORT_MAX) ?? s(c.employee_range, SHORT_MAX),
      industry: s(c.industry, PLACE_MAX) ?? s(list(c.linkedin_industry)[0], PLACE_MAX),
    },
  };
}

export function readCompany(raw: unknown): CompanyHit | null {
  const r = obj(raw);
  const domain = bareDomain(r.domain) ?? bareDomain(r._id);
  const name = s(r.name, NAME_MAX) ?? domain;
  const key = domain ?? s(r._id, NAME_MAX);
  if (!name || !key) return null;
  return {
    key,
    name,
    domain,
    industry: s(r.industry, PLACE_MAX) ?? s(list(r.linkedin_industry)[0], PLACE_MAX),
    employeeRange: s(r.employee_range, SHORT_MAX),
    revenueRange: s(r.revenue_range, SHORT_MAX),
    city: s(r.city, PLACE_MAX),
    state: s(r.state, PLACE_MAX),
    country: s(r.country, PLACE_MAX),
  };
}

// ---- Errors -------------------------------------------------------------------------------------------------------

const SERVER_ERROR = 500;

export class MoltSetsError extends Error {
  code: string;
  status: number;
  retryAfter: number | null;
  constructor(code: string, status: number, message: string, retryAfter: number | null = null) {
    super(message);
    this.code = code;
    this.status = status;
    this.retryAfter = retryAfter;
  }
  /** Worth trying again in a moment. */
  get hiccup() {
    return this.code === "network" || this.code === "rate_limited" || this.code === "search_concurrency_exceeded" || this.status >= SERVER_ERROR;
  }
  /** The plan's window is used up until it resets. */
  get fairUse() {
    return this.code === "fair_use_limit_exceeded" || this.code === "fair_use_requests_exceeded";
  }
}

const PLAIN: Record<string, string> = {
  insufficient_tokens: "The lead database is out of credits. Tell the owner to contact Morning Telos support.",
  unauthorized: "Lead search isn't set up right on our side. Tell the owner to contact Morning Telos support.",
  account_inactive: "Lead search isn't set up right on our side. Tell the owner to contact Morning Telos support.",
  forbidden: "Lead search isn't set up right on our side. Tell the owner to contact Morning Telos support.",
  plan_restricted: "The lead database's plan doesn't include this search.",
  invalid_input: "That search couldn't run. Change a filter and try again.",
};
const TRY_AGAIN = "Couldn't reach the lead database. Try again in a few minutes.";

/** What to tell the agent, in one short line. */
export function plainMoltSetsError(e: unknown): string {
  if (!(e instanceof MoltSetsError)) return TRY_AGAIN;
  if (e.fairUse) return "The lead database's limit is reached for now. Try again later today.";
  return PLAIN[e.code] ?? TRY_AGAIN;
}

// ---- The client ---------------------------------------------------------------------------------------------------

export type Envelope = { status: "ok" | "not_found"; results: unknown };
export type ClientOptions = { key: string; fetch?: Fetch; sleep?: (ms: number) => Promise<void>; tries?: number; baseWait?: number; timeoutMs?: number };

const TRIES = 4;
const BASE_WAIT_MS = 400;
const CONCURRENCY_WAIT_MS = 1000;
const MAX_WAIT_MS = 30_000;
const TIMEOUT_MS = 30_000;
const MS_PER_SECOND = 1000;
const BACKOFF = 2;
const BAD_GATEWAY = 502;
const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** How long to wait before try number `i` (from 0) after this error. */
export function waitFor(e: MoltSetsError, i: number, base = BASE_WAIT_MS): number {
  if (e.code === "search_concurrency_exceeded") return CONCURRENCY_WAIT_MS;
  return Math.min(MAX_WAIT_MS, (e.retryAfter ?? 0) * MS_PER_SECOND || base * BACKOFF ** i);
}

export function moltsets(opts: ClientOptions) {
  const f = opts.fetch ?? fetch;
  const sleep = opts.sleep ?? realSleep;
  const tries = Math.max(1, opts.tries ?? TRIES);

  async function once(tool: string, body: Record<string, unknown>): Promise<Envelope> {
    let res: Response;
    try {
      res = await f(`${MOLTSETS_API}/${tool}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${opts.key.trim()}`, "Content-Type": "application/json", "User-Agent": "morningtelos/1.0" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(opts.timeoutMs ?? TIMEOUT_MS),
      });
    } catch (e) {
      throw new MoltSetsError("network", 0, e instanceof Error ? e.message : "Network error");
    }
    const text = await res.text();
    let json: Record<string, unknown> = {};
    try {
      json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      if (res.ok) throw new MoltSetsError("bad_response", BAD_GATEWAY, "MoltSets sent something that isn't JSON");
    }
    if (!res.ok) {
      const err = obj(json.error);
      const after = Number(obj(json.metadata).retry_after ?? res.headers.get("retry-after"));
      throw new MoltSetsError(s(err.code, SHORT_MAX) ?? `http_${res.status}`, res.status, s(err.message) ?? `MoltSets ${res.status} on ${tool}`, Number.isFinite(after) && after > 0 ? after : null);
    }
    return { status: json.status === "ok" ? "ok" : "not_found", results: json.results ?? null };
  }

  /** One tool call. A hiccup is tried again with growing waits; anything else is thrown at once. */
  async function call(tool: string, body: Record<string, unknown>, i = 0): Promise<Envelope> {
    try {
      return await once(tool, body);
    } catch (e) {
      if (!(e instanceof MoltSetsError) || !e.hiccup || i >= tries - 1) throw e;
      await sleep(waitFor(e, i, opts.baseWait));
      return call(tool, body, i + 1);
    }
  }

  const page = (limit?: number) => ({ limit: Math.max(1, Math.min(PAGE_MAX, limit ?? PAGE_MAX)), offset: 0 });
  const rowsOf = (env: Envelope) => {
    const r = obj(env.results);
    return { rows: list(r.results), total: typeof r.total === "number" ? r.total : 0 };
  };

  return {
    async searchPeople(filters: Filters, limit?: number) {
      const { rows, total } = rowsOf(await call("search_people", { ...filters, ...page(limit) }));
      return { rows: rows.map(readPerson).filter((x): x is PersonHit => Boolean(x)), total };
    },
    async searchCompanies(filters: Filters, limit?: number) {
      const { rows, total } = rowsOf(await call("search_companies", { ...filters, ...page(limit) }));
      return { rows: rows.map(readCompany).filter((x): x is CompanyHit => Boolean(x)), total };
    },
  };
}

export type MoltSets = ReturnType<typeof moltsets>;
