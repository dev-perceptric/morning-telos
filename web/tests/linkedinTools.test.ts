// Midas's LinkedIn tools (src/lib/linkedin/tools.ts) with fake deps: only Midas gets them and only with a LinkedIn
// connected, each one saves an approval with the exact words and who gets them, autopilot queues directly, the checks
// hold (a known lead, a profile link, the note and message lengths), and an approval is checked again before it queues.
// Also the lines Settings, LinkedIn and the Leads tab show (limits.ts, leads.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import type { ToolContext } from "../src/lib/agentLoop.ts";
import type { Approval, NewApproval } from "../src/lib/approvals.ts";
import { DRY_RUN_NOTE, isLinkedInApproval, LINKEDIN_PRODUCT, linkedinToolSource, MESSAGE_MAX, NOTE_MAX, NOT_CONNECTED, runLinkedInApproval, type LinkedInLead, type LinkedInToolDeps } from "../src/lib/linkedin/tools.ts";
import { PENDING_WARN, usageLines, type AccountUse } from "../src/lib/linkedin/limits.ts";
import { sendStatusText, sendTag } from "../src/lib/leads.ts";

const WS = "ws-1";
const LEAD_ID = "11111111-2222-4333-8444-555555555555";
const APPROVAL_ID = 42;
const AUTOPILOT = 2;
const ASK = 1;
const TUESDAY_10 = Date.parse("2026-11-03T10:00:00Z");
const PENDING_MANY = PENDING_WARN + 1;
const QUEUED = 3;
const INVITES_TODAY = 2;
const INVITES_WEEK = 4;
const BASE_LINES = 2;

const LEAD: LinkedInLead = { id: LEAD_ID, name: "Ana Diaz", company: "Acme Dental", linkedin: "https://www.linkedin.com/in/ana-diaz" };
const ctx = (o: { agent?: ToolContext["agent"]; trust?: number } = {}) => ({ workspace: { id: WS }, agent: o.agent ?? "sales", threadId: "t1", trust: o.trust ?? ASK, emit: () => {} }) as unknown as ToolContext;

function setup(o: { accounts?: number; lead?: LinkedInLead | null; live?: boolean; queueError?: string } = {}) {
  const approvals: NewApproval[] = [];
  const queued: Parameters<LinkedInToolDeps["queue"]>[1][] = [];
  const activity: string[] = [];
  const deps: LinkedInToolDeps = {
    accounts: async (ws) => (ws === WS ? Array.from({ length: o.accounts ?? 1 }, (_, i) => ({ id: `acc${i}`, name: "Sam" })) : []),
    lead: async (ws, id) => {
      if (ws !== WS || id !== LEAD_ID) return null;
      return o.lead === undefined ? LEAD : o.lead;
    },
    live: async () => o.live ?? false,
    queue: async (_ws, s) => {
      if (o.queueError) throw new Error(o.queueError);
      queued.push(s);
      return "send-1";
    },
    saveApproval: async (a) => (approvals.push(a), { id: APPROVAL_ID }),
    activity: async (row) => void activity.push(row.text),
  };
  return { deps, approvals, queued, activity };
}

const toolsOf = async (deps: LinkedInToolDeps, c = ctx()) => (await linkedinToolSource(deps)(c)).tools;
const tool = async (deps: LinkedInToolDeps, name: string) => (await toolsOf(deps)).find((t) => t.definition.name === name)!;

test("only Midas gets the LinkedIn tools, and only with a LinkedIn connected", async () => {
  const { deps } = setup();
  assert.deepEqual((await toolsOf(deps)).map((t) => t.definition.name), ["linkedin_invite", "linkedin_message"]);
  assert.ok((await toolsOf(deps)).every((t) => t.write));
  assert.deepEqual(await linkedinToolSource(deps)(ctx({ agent: "seo" })), { tools: [], missing: [] });
  assert.deepEqual(await linkedinToolSource(setup({ accounts: 0 }).deps)(ctx()), { tools: [], missing: [NOT_CONNECTED] });
  assert.ok(NOT_CONNECTED.includes("Settings, LinkedIn"));
});

test("an invite saves an approval with the exact note and who gets it, and nothing is queued", async () => {
  const s = setup();
  const r = await (await tool(s.deps, "linkedin_invite")).run({ lead_id: LEAD_ID, note: "Hi {{first_name}}, we help dental offices." }, ctx());
  assert.deepEqual(r.approval, { id: APPROVAL_ID, title: "LinkedIn invite to Ana Diaz, Acme Dental" });
  assert.equal(s.queued.length, 0);
  const ap = s.approvals[0]!;
  assert.deepEqual([ap.product, ap.tool, ap.agent, ap.workspace_id], [LINKEDIN_PRODUCT, "linkedin_invite", "sales", WS]);
  assert.deepEqual(ap.input, { to: "Ana Diaz, Acme Dental", linkedin: LEAD.linkedin, note: "Hi Ana, we help dental offices.", lead_id: LEAD_ID });
  assert.ok(ap.why!.includes(DRY_RUN_NOTE), "the owner sees it is a dry run while sending is off");
  assert.ok(s.activity[0]!.includes("for your approval"));
  const live = setup({ live: true });
  await (await tool(live.deps, "linkedin_invite")).run({ lead_id: LEAD_ID }, ctx());
  assert.ok(!live.approvals[0]!.why!.includes(DRY_RUN_NOTE));
  assert.equal(live.approvals[0]!.input.note, "", "an invite can go with no note");
});

test("on autopilot Midas queues the send himself", async () => {
  const s = setup({ live: true });
  const r = await (await tool(s.deps, "linkedin_message")).run({ lead_id: LEAD_ID, message: "Thanks for connecting, {{first_name}}." }, ctx({ trust: AUTOPILOT }));
  assert.equal(s.approvals.length, 0);
  assert.deepEqual(s.queued, [{ leadId: LEAD_ID, kind: "message", body: "Thanks for connecting, Ana.", approvalId: null, by: null }]);
  assert.ok(r.content.includes("is in the queue"));
  assert.ok(s.activity[0]!.includes("on autopilot"));
  const dry = setup();
  const d = await (await tool(dry.deps, "linkedin_invite")).run({ lead_id: LEAD_ID }, ctx({ trust: AUTOPILOT }));
  assert.ok(d.content.startsWith("Dry run"));
  const refused = await (await tool(setup({ queueError: "A LinkedIn message to this lead is already waiting" }).deps, "linkedin_message")).run({ lead_id: LEAD_ID, message: "Hi" }, ctx({ trust: AUTOPILOT }));
  assert.deepEqual([refused.isError, refused.content], [true, "A LinkedIn message to this lead is already waiting"]);
});

test("the checks: a known lead with a profile link, a short note, a message that isn't empty or too long", async () => {
  const s = setup();
  const invite = await tool(s.deps, "linkedin_invite");
  const message = await tool(s.deps, "linkedin_message");
  assert.ok((await invite.run({ lead_id: "nope" }, ctx())).content.includes("find_leads"));
  assert.ok((await invite.run({ lead_id: LEAD_ID, note: "x".repeat(NOTE_MAX + 1) }, ctx())).content.includes(`${NOTE_MAX} or fewer`));
  assert.equal((await message.run({ lead_id: LEAD_ID, message: "  " }, ctx())).isError, true);
  assert.equal((await message.run({ lead_id: LEAD_ID, message: "x".repeat(MESSAGE_MAX + 1) }, ctx())).isError, true);
  const noProfile = await (await tool(setup({ lead: { ...LEAD, linkedin: null } }).deps, "linkedin_invite")).run({ lead_id: LEAD_ID }, ctx());
  assert.ok(noProfile.content.includes("Never guess it"));
  assert.equal(s.approvals.length, 0);
});

test("an approved send is checked again, then queued with the approval and the approver", async () => {
  const ap = { workspace_id: WS, agent: "sales", product: LINKEDIN_PRODUCT, tool: "linkedin_invite", input: { lead_id: LEAD_ID, note: "Edited by the owner, {{first_name}}" }, id: APPROVAL_ID, decided_by: "u1" } as Pick<Approval, "workspace_id" | "agent" | "product" | "tool" | "input" | "id" | "decided_by">;
  assert.equal(isLinkedInApproval(ap), true);
  const s = setup();
  const r = await runLinkedInApproval(ap, s.deps);
  assert.equal(r.ok, true);
  assert.ok(r.text.startsWith("Dry run"));
  assert.deepEqual(s.queued, [{ leadId: LEAD_ID, kind: "invite", body: "Edited by the owner, Ana", approvalId: APPROVAL_ID, by: "u1" }]);
  assert.deepEqual(await runLinkedInApproval({ ...ap, agent: "seo" } as typeof ap, s.deps), { ok: false, text: "This change isn't allowed." });
  assert.deepEqual(await runLinkedInApproval({ ...ap, tool: "linkedin_delete" }, s.deps), { ok: false, text: "This change isn't allowed." });
  assert.equal((await runLinkedInApproval(ap, setup({ accounts: 0 }).deps)).text, NOT_CONNECTED, "a LinkedIn disconnected since is caught");
  assert.equal((await runLinkedInApproval({ ...ap, workspace_id: "ws-2" }, s.deps)).ok, false, "another workspace's lead isn't found");
  assert.equal(s.queued.length, 1);
});

test("Settings, LinkedIn shows today, this week, warm-up, a pause and what waits", () => {
  const use: AccountUse = { limits: {}, warm_from: "2026-11-01", invites_paused_until: new Date(TUESDAY_10 + 1).toISOString(), invites_today: INVITES_TODAY, messages_today: 1, invites_week: INVITES_WEEK, messages_week: 1, pending_invites: PENDING_MANY, invites_waiting: 1, queued: QUEUED };
  const lines = usageLines(use, TUESDAY_10);
  assert.equal(lines[0], "Today: 2 of 9 invites, 1 of 40 messages.");
  assert.equal(lines[1], "This week: 4 of 80 invites, 1 message.");
  assert.ok(lines.some((l) => l.startsWith("Warming up: 9 invites a day")));
  assert.ok(lines.some((l) => l.startsWith("Invites paused until")));
  assert.ok(lines.includes("3 sends wait in the queue."));
  assert.ok(lines.includes("1 invite waits for an answer. Midas withdraws them after 28 days."));
  assert.ok(lines.some((l) => l.startsWith(`${PENDING_MANY} invites are pending`)));
  assert.equal(usageLines({ ...use, warm_from: null, invites_paused_until: null, pending_invites: null, invites_waiting: 0, queued: 0 }, TUESDAY_10).length, BASE_LINES);
});

test("the Leads tab says where each LinkedIn send is", () => {
  const send = { id: "s1", lead_id: LEAD_ID, kind: "invite", body: "Hi", status: "sent", reason: null, dry: false, wake_at: null, accepted_at: null, withdrawn_at: null, sent_at: "2026-11-03T10:00:00Z", created_at: "2026-11-03T09:00:00Z" } as Parameters<typeof sendStatusText>[0];
  const cases = [
    [send, "Invite sent"],
    [{ ...send, accepted_at: "2026-11-04T10:00:00Z" }, "accepted"],
    [{ ...send, status: "queued" }, "waiting to go"],
    [{ ...send, status: "skipped", dry: true }, "Dry run"],
    [{ ...send, status: "unknown" }, "may have gone"],
  ] as const;
  cases.forEach(([s, expect]) => assert.ok(sendStatusText(s).includes(expect), `${s.status}: ${sendStatusText(s)}`));
  assert.equal(sendTag([send]), "Invite sent");
  assert.equal(sendTag([{ ...send, accepted_at: "2026-11-04T10:00:00Z" }]), "Connected on LinkedIn");
  assert.equal(sendTag([]), null);
});
