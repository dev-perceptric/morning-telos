// Midas's LinkedIn tools (step 3 of LinkedIn outreach; supabase/045_linkedin_send.sql): linkedin_invite asks to
// connect with a lead, with a short note, and linkedin_message writes to a lead who is connected. Each one saves an
// approval that shows the owner the exact words and who gets them, unless Midas is on autopilot. Approving puts it in
// the queue the worker runs (src/lib/linkedin/send.ts): in work hours, within the daily limits, a few minutes apart,
// and only as a dry run until LinkedIn sending is on. runLinkedInApproval checks it all again before it queues.
// Only Midas gets these tools, and only while the workspace has a LinkedIn connected. Pure: the database comes in as
// deps (src/lib/teamTools.ts).
import type { ToolContext, ToolDef, ToolResult, Trust } from "../agentLoop.ts";
import { APPROVAL_MESSAGES, type Approval, type NewApproval, type RunResult } from "../approvals.ts";
import type { ActivityRow } from "../productTools.ts";
import type { ToolSource } from "../toolRegistry.ts";
import { fillName, type SendKind } from "./send.ts";

/** Approvals saved here carry this as their product. */
export const LINKEDIN_PRODUCT = "linkedin";
export const isLinkedInApproval = (ap: Pick<Approval, "product">) => ap.product === LINKEDIN_PRODUCT;

const AGENT = "sales";
const AUTOPILOT: Trust = 2;
/** Midas keeps an invite note shorter than LinkedIn's own 300, so it reads as a person's. */
export const NOTE_MAX = 200;
export const MESSAGE_MAX = 8000;
const ERR_MAX = 300;
/** An approval's title is 200 letters at most (013_approvals.sql). */
const TITLE_MAX = 200;
const errText = (e: unknown) => String((e as Error)?.message ?? e).slice(0, ERR_MAX);

/** What Midas reads in his prompt when no LinkedIn is connected. */
export const NOT_CONNECTED = "LinkedIn isn't connected, so you can't send LinkedIn invites or messages. The owner connects their LinkedIn in Settings, LinkedIn.";
export const DRY_RUN_NOTE = "LinkedIn sending isn't turned on yet, so this is a dry run: Midas shows what he would send, and nothing goes out.";

export type LinkedInLead = { id: string; name: string; company: string; linkedin: string | null };

export type LinkedInToolDeps = {
  /** The workspace's LinkedIn accounts that can send now (live, with a session). */
  accounts: (workspaceId: string) => Promise<{ id: string; name: string | null }[]>;
  lead: (workspaceId: string, id: string) => Promise<LinkedInLead | null>;
  /** True when sends really go out: LINKEDIN_LIVE and the workspace's switch both on. */
  live: (workspaceId: string) => Promise<boolean>;
  /** Queues an approved send (linkedin_send_queue). Throws with a plain reason when it can't. */
  queue: (workspaceId: string, s: { leadId: string; kind: SendKind; body: string; approvalId: number | null; by: string | null }) => Promise<string>;
  saveApproval: (a: NewApproval) => Promise<{ id: number }>;
  activity: (row: ActivityRow) => Promise<void>;
  log?: (message: string) => void;
};

const TOOL_KIND: Record<string, SendKind> = { linkedin_invite: "invite", linkedin_message: "message" };
const TEXT_FIELD: Record<SendKind, "note" | "message"> = { invite: "note", message: "message" };

type Checked = { ok: true; lead: LinkedInLead; body: string; title: string; why: string; input: Record<string, unknown> } | { ok: false; error: string };

/** The checks a send must pass both when Midas asks and when the owner approves (maybe with edited words). */
async function check(kind: SendKind, input: Record<string, unknown>, ws: string, deps: LinkedInToolDeps): Promise<Checked> {
  const id = typeof input.lead_id === "string" ? input.lead_id.trim() : "";
  const lead = id ? await deps.lead(ws, id) : null;
  if (!lead) return { ok: false, error: "No lead has that id. Find the lead with find_leads first, and use its id." };
  if (!lead.linkedin) return { ok: false, error: `${lead.name} has no LinkedIn profile on the leads list. Add their profile link with save_lead first. Never guess it.` };
  const field = TEXT_FIELD[kind];
  const raw = typeof input[field] === "string" ? (input[field] as string) : "";
  const body = fillName(raw, lead.name).trim();
  if (kind === "invite" && body.length > NOTE_MAX) return { ok: false, error: `The note is ${body.length} letters. Keep it to ${NOTE_MAX} or fewer.` };
  if (kind === "message" && !body) return { ok: false, error: "Write the message first." };
  if (kind === "message" && body.length > MESSAGE_MAX) return { ok: false, error: `The message is ${body.length} letters. Keep it to ${MESSAGE_MAX.toLocaleString("en-US")} or fewer.` };
  if (!(await deps.accounts(ws)).length) return { ok: false, error: NOT_CONNECTED };
  const dry = (await deps.live(ws)) ? "" : ` ${DRY_RUN_NOTE}`;
  const to = `${lead.name}${lead.company ? `, ${lead.company}` : ""}`;
  const title = (kind === "invite" ? `LinkedIn invite to ${to}` : `LinkedIn message to ${to}`).slice(0, TITLE_MAX);
  const why = `Midas sends this from your team's LinkedIn on a weekday in work hours, a few minutes apart, within your daily limits.${dry}`;
  return { ok: true, lead, body, title, why, input: { to, linkedin: lead.linkedin, [field]: body, lead_id: lead.id } };
}

/** Queues a checked send and says what happens next. */
async function queue(kind: SendKind, c: Extract<Checked, { ok: true }>, ws: string, deps: LinkedInToolDeps, approvalId: number | null, by: string | null): Promise<string> {
  await deps.queue(ws, { leadId: c.lead.id, kind, body: c.body, approvalId, by });
  const live = await deps.live(ws);
  const what = kind === "invite" ? "invite" : "message";
  return live
    ? `The LinkedIn ${what} to ${c.lead.name} is in the queue. It goes out on a weekday in work hours, within your daily limits. Its status shows on the lead in the Leads tab.`
    : `Dry run: the LinkedIn ${what} to ${c.lead.name} is in the queue, but LinkedIn sending isn't on yet, so nothing goes out. The lead shows what would have been sent.`;
}

const DEFS: Record<string, { description: string; input_schema: Record<string, unknown>; label: string }> = {
  linkedin_invite: {
    description:
      "Ask to connect with a lead on LinkedIn, from the team's connected LinkedIn, with an optional short note (200 letters at most). Use {{first_name}} for their first name. Write the note only from what the leads list and Knowledge say about them. It waits for the owner's approval unless you are on autopilot.",
    input_schema: {
      type: "object",
      properties: {
        lead_id: { type: "string", description: "The lead's id from find_leads. The lead needs a LinkedIn profile link." },
        note: { type: "string", description: "A short, friendly note: who you are and why you'd like to connect. Leave out for no note." },
      },
      required: ["lead_id"],
    },
    label: "Preparing a LinkedIn invite",
  },
  linkedin_message: {
    description:
      "Write to a lead on LinkedIn who is connected with the team's LinkedIn. Use {{first_name}} for their first name. Only facts from the leads list, the LinkedIn messages and Knowledge. It waits for the owner's approval unless you are on autopilot. It stops on its own if the lead replies or the owner writes to them first.",
    input_schema: {
      type: "object",
      properties: {
        lead_id: { type: "string", description: "The lead's id from find_leads. The lead needs a LinkedIn profile link." },
        message: { type: "string", description: "The message, as plain text. Short lines and one clear ask." },
      },
      required: ["lead_id", "message"],
    },
    label: "Preparing a LinkedIn message",
  },
};

function sendTool(name: string, deps: LinkedInToolDeps): ToolDef {
  const def = DEFS[name];
  const kind = TOOL_KIND[name];
  return {
    definition: { name, description: def.description, input_schema: def.input_schema as ToolDef["definition"]["input_schema"] },
    label: def.label,
    write: true,
    async run(input, c: ToolContext): Promise<ToolResult> {
      const ws = c.workspace.id;
      const checked = await check(kind, input ?? {}, ws, deps);
      if (!checked.ok) return { content: checked.error, isError: true };
      if (c.trust < AUTOPILOT) {
        const ap = await deps.saveApproval({ workspace_id: ws, thread_id: c.threadId, agent: c.agent, product: LINKEDIN_PRODUCT, tool: name, input: checked.input, title: checked.title, why: checked.why });
        await deps.activity({ workspace_id: ws, agent: c.agent, thread_id: c.threadId, approval_id: ap.id, text: `prepared "${checked.title}" for your approval` }).catch((e) => deps.log?.(`Activity wasn't saved: ${errText(e)}`));
        return { content: APPROVAL_MESSAGES.saved(ap.id), approval: { id: ap.id, title: checked.title } };
      }
      try {
        const line = await queue(kind, checked, ws, deps, null, null);
        await deps.activity({ workspace_id: ws, agent: c.agent, thread_id: c.threadId, approval_id: null, text: `queued "${checked.title}" on autopilot` }).catch((e) => deps.log?.(`Activity wasn't saved: ${errText(e)}`));
        return { content: line };
      } catch (e) {
        return { content: errText(e), isError: true };
      }
    },
  };
}

/** linkedin_invite and linkedin_message for Midas only, while a LinkedIn that can send is connected. */
export function linkedinToolSource(deps: LinkedInToolDeps): ToolSource {
  const tools = Object.keys(DEFS).map((n) => sendTool(n, deps));
  return async (ctx) => {
    if (ctx.agent !== AGENT) return { tools: [], missing: [] };
    return (await deps.accounts(ctx.workspace.id)).length ? { tools, missing: [] } : { tools: [], missing: [NOT_CONNECTED] };
  };
}

/** Queues an approved LinkedIn send after checking it again: Midas's own, a known tool, a lead that is still there. */
export async function runLinkedInApproval(ap: Pick<Approval, "workspace_id" | "agent" | "product" | "tool" | "input" | "id" | "decided_by">, deps: LinkedInToolDeps): Promise<RunResult> {
  if (ap.product !== LINKEDIN_PRODUCT || ap.agent !== AGENT || !Object.hasOwn(TOOL_KIND, ap.tool)) return { ok: false, text: "This change isn't allowed." };
  const kind = TOOL_KIND[ap.tool];
  const checked = await check(kind, ap.input ?? {}, ap.workspace_id, deps);
  if (!checked.ok) return { ok: false, text: checked.error };
  try {
    return { ok: true, text: await queue(kind, checked, ap.workspace_id, deps, ap.id, ap.decided_by) };
  } catch (e) {
    deps.log?.(`Approved ${ap.tool} for workspace ${ap.workspace_id} wasn't queued: ${errText(e)}`);
    return { ok: false, text: errText(e) };
  }
}
