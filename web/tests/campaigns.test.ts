// Campaigns: the list and the words (src/lib/campaigns.ts), the sender (src/lib/campaignSend.ts), approving
// and testing (src/lib/emailWork.ts) and the tools (src/lib/campaignTools.ts). Fakes only: no Gmail, no database.
import assert from "node:assert/strict";
import test from "node:test";
import type { ToolContext } from "../src/lib/agentLoop.ts";
import { CAMPAIGNS_PER_RUN, sendDue, type DueCampaign, type SendDeps } from "../src/lib/campaignSend.ts";
import { sendOne } from "../src/lib/campaignSendServer.ts";
import { campaignToolSource, type CampaignToolDeps } from "../src/lib/campaignTools.ts";
import { batchSize, CAMPAIGN_MOVED, campaignSaved, campaignsSummary, cleanAddress, cleanCampaign, emailFor, fillIn, footer, nextMorning, parseContacts } from "../src/lib/campaigns.ts";
import { EMAIL_MESSAGES, emailAct, unsubscribePage, type EmailDeps } from "../src/lib/emailWork.ts";
import { composioUser } from "../src/lib/composio/composio.ts";
import { BASE, fakeComposio, KEY } from "./fakeComposio.ts";
import { fakeDb } from "./server/fakeDb.ts";

// ─────────────── the list and the words ───────────────

test("parseContacts reads a CSV with a header, or plain rows, and skips bad and repeated emails", () => {
  const withHead = parseContacts('Name,Email,List\n"Lopez, Maria",MARIA@lopez.com,VIP\nDan Price,dan@price.com,\nNo Email,,x\nAgain,maria@lopez.com,VIP\n', "Customers");
  assert.deepEqual(withHead, {
    rows: [
      { email: "maria@lopez.com", name: "Lopez, Maria", list: "VIP" },
      { email: "dan@price.com", name: "Dan Price", list: "Customers" },
    ],
    bad: 2,
  });
  assert.deepEqual(parseContacts("ana@ruiz.com,Ana Ruiz\nnot-an-email\n", "Leads"), { rows: [{ email: "ana@ruiz.com", name: "Ana Ruiz", list: "Leads" }], bad: 1 });
  assert.deepEqual(parseContacts("﻿email;first_name\nx@y.co;Xi\n").rows, [{ email: "x@y.co", name: "Xi", list: "Customers" }]);
  assert.deepEqual(parseContacts(""), { rows: [], bad: 0 });
});

test("fillIn, footer and emailFor make each person's email", () => {
  assert.equal(fillIn("Hi {{first_name}}, {{ name }}!", { name: "Maria Lopez" }), "Hi Maria, Maria Lopez!");
  assert.equal(fillIn("Hi {{first_name}},", { name: "" }), "Hi there,");
  const foot = footer("Perceptric", "123 Main St\nAustin, TX 78701", "https://app.test/api/unsubscribe?t=abc");
  assert.match(foot, /^\n\n--\nPerceptric\n123 Main St\nAustin, TX 78701\nYou're getting this because you're on Perceptric's list\. Unsubscribe: https:\/\/app\.test\/api\/unsubscribe\?t=abc$/);
  assert.deepEqual(emailFor({ name: "Dan Price" }, { subject: "For {{first_name}}", body: "Hi {{first_name}}" }, "\n\nfoot"), { subject: "For Dan", body: "Hi Dan\n\nfoot" });
});

test("batchSize keeps each run small and each inbox under its daily limit", () => {
  assert.equal(batchSize("gmail", 0), 20);
  assert.equal(batchSize("gmail", 390), 10);
  assert.equal(batchSize("gmail", 400), 0);
  assert.equal(batchSize("outlook", 245), 5);
});

test("cleanCampaign, cleanAddress and campaignsSummary", () => {
  assert.deepEqual(cleanCampaign({ subject: " News ", body: " Hi ", list: "" }), { ok: true, value: { subject: "News", body: "Hi", list: null } });
  assert.deepEqual(cleanCampaign({ subject: "", body: "x" }), { ok: false, error: "Write the subject." });
  assert.deepEqual(cleanCampaign({ subject: "x", body: " " }), { ok: false, error: "Write the email." });
  assert.equal(cleanAddress("123 Main St, Austin TX"), "123 Main St, Austin TX");
  assert.equal(cleanAddress("Austin"), null);
  assert.equal(cleanAddress(null), null);
  assert.equal(campaignsSummary([], 0), null);
  assert.equal(campaignsSummary([{ status: "scheduled", sent_count: 0 }, { status: "sent", sent_count: 212 }], 230), "230 people on your list, 1 campaign going out, the last one went to 212.");
});

test("campaignSaved: a change counts only when a row changed", () => {
  campaignSaved({ data: [{ id: "c1" }], error: null });
  assert.throws(() => campaignSaved({ data: [], error: null }), { message: CAMPAIGN_MOVED });
  assert.throws(() => campaignSaved({ data: null, error: { message: "permission denied" } }), { message: "That didn't save. Try again." });
});

test("nextMorning is the next 9 in the morning at least an hour away", () => {
  const at = (day: number, h: number, m = 0) => new Date(2027, 0, day, h, m).getTime();
  assert.equal(nextMorning(at(8, 6)).getTime(), at(8, 9));
  assert.equal(nextMorning(at(8, 8, 30)).getTime(), at(9, 9));
  assert.equal(nextMorning(at(8, 15)).getTime(), at(9, 9));
  assert.equal(nextMorning(at(31, 23)).getTime(), new Date(2027, 1, 1, 9).getTime());
});

// ─────────────── the sender ───────────────

const NOW = Date.parse("2027-01-08T12:00:00Z");
const camp = (o: Partial<DueCampaign> = {}): DueCampaign => ({ id: "c1", workspace_id: "w1", subject: "News for {{first_name}}", body: "Hi {{first_name}}", list: null, status: "scheduled", from_app: null, ...o });
const people = (n: number, from = 0) => Array.from({ length: n }, (_, i) => ({ id: `p${from + i}`, email: `p${from + i}@x.com`, name: `Person ${from + i}`, token: `t${from + i}` }));

/** One campaign's state kept like the database keeps it: a mark is taken once, and only while the campaign is sending. */
function sender(o: { due?: DueCampaign[]; inbox?: "gmail" | "outlook" | null; address?: boolean | ((ws: string) => boolean); sentToday?: number; contacts?: ReturnType<typeof people>; send?: (to: string, ws: string) => void | Promise<void>; settle?: (campaign: string) => void } = {}) {
  const due = o.due ?? [camp()];
  const contacts = o.contacts ?? people(3);
  const sends: { to: string; subject: string; body: string }[] = [];
  const status = new Map<string, string>(due.map((c) => [c.id, c.status]));
  /** "<campaign>:<contact>" → how it went */
  const marks = new Map<string, string>();
  const errors: string[] = [];
  const checked: string[] = [];
  const logs: string[] = [];
  const deps: SendDeps = {
    due: async () => due.map((c) => ({ ...c, status: status.get(c.id) as DueCampaign["status"] })),
    checked: async (ids) => void checked.push(...ids),
    inbox: async () => (o.inbox === undefined ? "gmail" : o.inbox),
    sender: async (ws) => ((typeof o.address === "function" ? o.address(ws) : o.address !== false) ? { business: "Perceptric", address: "123 Main St, Austin TX" } : null),
    sentToday: async () => o.sentToday ?? 0,
    start: async (id) => void (status.get(id) === "scheduled" && status.set(id, "sending")),
    next: async (id, n) => contacts.filter((p) => !marks.has(`${id}:${p.id}`)).slice(0, n),
    claim: async (id, who) => {
      if (status.get(id) !== "sending" || marks.has(`${id}:${who}`)) return false;
      marks.set(`${id}:${who}`, "sending");
      return true;
    },
    send: async (ws, _app, to, subject, body) => {
      await o.send?.(to, ws);
      sends.push({ to, subject, body });
    },
    settle: async (id, who, how, error) => {
      o.settle?.(id);
      marks.set(`${id}:${who}`, how);
      if (error) errors.push(error);
    },
    release: async (id, who) => void marks.delete(`${id}:${who}`),
    finish: async (id) => status.get(id) === "sending" && (status.set(id, "sent"), true),
    unsubscribeUrl: (t) => `https://app.test/api/unsubscribe?t=${t}`,
    log: (m) => void logs.push(m),
    now: () => NOW,
  };
  return { deps, sends, status, marks, errors, checked, logs };
}

test("sendDue sends each person their own email with the footer, and finishes a small list", async () => {
  const s = sender();
  assert.deepEqual(await sendDue(s.deps), { sent: 3, failed: 0, finished: 1 });
  assert.deepEqual(s.sends[0], { to: "p0@x.com", subject: "News for Person", body: "Hi Person\n\n--\nPerceptric\n123 Main St, Austin TX\nYou're getting this because you're on Perceptric's list. Unsubscribe: https://app.test/api/unsubscribe?t=t0" });
  assert.equal(s.status.get("c1"), "sent");
  assert.deepEqual([...s.marks.values()], ["sent", "sent", "sent"]);
});

test("sendDue sends a big list a batch at a time, and stops at the inbox's daily limit", async () => {
  const big = sender({ contacts: people(50) });
  assert.deepEqual(await sendDue(big.deps), { sent: 20, failed: 0, finished: 0 });
  assert.equal(big.status.get("c1"), "sending");
  const nearlyFull = sender({ contacts: people(50), sentToday: 395 });
  assert.equal((await sendDue(nearlyFull.deps)).sent, 5);
  const full = sender({ contacts: people(50), sentToday: 400 });
  assert.deepEqual(await sendDue(full.deps), { sent: 0, failed: 0, finished: 0 });
  assert.equal(full.status.get("c1"), "scheduled", "a full day changes nothing");
});

test("sendDue waits without an inbox or an address, records one bad address, and stops when the inbox can't send", async () => {
  for (const s of [sender({ inbox: null }), sender({ address: false })]) {
    assert.deepEqual(await sendDue(s.deps), { sent: 0, failed: 0, finished: 0 });
    assert.equal(s.sends.length, 0);
    assert.equal(s.status.get("c1"), "scheduled");
  }
  const throws = (e: Error, only?: string) => (to: string) => {
    if (!only || to === only) throw e;
  };
  const oneBad = sender({ send: throws(new Error("Invalid recipient"), "p1@x.com") });
  assert.deepEqual(await sendDue(oneBad.deps), { sent: 2, failed: 1, finished: 1 });
  assert.deepEqual([oneBad.marks.get("c1:p1"), oneBad.errors], ["failed", ["Invalid recipient"]]);
  const gone = sender({ due: [camp(), camp({ id: "c2" })], send: throws(Object.assign(new Error("Connect Gmail again in Settings, Apps."), { stop: true })) });
  assert.deepEqual(await sendDue(gone.deps), { sent: 0, failed: 0, finished: 0 });
  assert.equal(gone.marks.size, 0, "nobody is marked when the inbox itself can't send");
  assert.equal(gone.status.get("c2"), "scheduled", "the workspace's other campaigns wait too");
});

test("sendDue: two runs at the same time send 20 people 20 emails", async () => {
  const s = sender({ contacts: people(20), send: () => new Promise((r) => setTimeout(r, 2)) });
  const first = sendDue(s.deps);
  await new Promise((r) => setTimeout(r, 12));
  const both = await Promise.all([first, sendDue(s.deps)]);
  assert.equal(s.sends.length, 20);
  assert.equal(new Set(s.sends.map((x) => x.to)).size, 20);
  assert.equal(both[0].sent + both[1].sent, 20);
  assert.equal(s.status.get("c1"), "sent");
});

test("sendDue: one campaign's error doesn't hold up another's, and its person isn't emailed again", async () => {
  const s = sender({
    due: [camp(), camp({ id: "c2", workspace_id: "w2" })],
    contacts: people(2),
    settle: (id) => {
      if (id === "c1") throw new Error("database blip");
    },
  });
  assert.deepEqual(await sendDue(s.deps), { sent: 3, failed: 0, finished: 1 });
  assert.equal(s.status.get("c2"), "sent");
  assert.equal(s.marks.get("c1:p0"), "sending", "left for a person to check");
  assert.match(s.logs.join(), /Campaign c1 stopped for this run: database blip/);
  await sendDue(s.deps);
  assert.equal(s.sends.filter((x) => x.to === "p0@x.com").length, 2, "once for each campaign");
});

test("sendDue: an email that may have gone out is left for a person, never sent again", async () => {
  let times = 0;
  const s = sender({
    send: (to) => {
      if (to === "p0@x.com" && ++times) throw Object.assign(new Error("We didn't hear back from Gmail."), { unsure: true });
    },
  });
  assert.deepEqual(await sendDue(s.deps), { sent: 0, failed: 0, finished: 0 });
  assert.equal(s.marks.get("c1:p0"), "sending");
  assert.deepEqual(await sendDue(s.deps), { sent: 2, failed: 0, finished: 1 });
  assert.equal(times, 1);
});

test("sendDue: a campaign stopped after 5 of 20 sends nothing more, and stays stopped", async () => {
  const s = sender({
    contacts: people(20),
    send: () => {
      if (s.sends.length === 4) s.status.set("c1", "canceled");
    },
  });
  assert.deepEqual(await sendDue(s.deps), { sent: 5, failed: 0, finished: 0 });
  assert.equal(s.status.get("c1"), "canceled");
});

test("sendDue: 20 campaigns that can't go out don't block the one that can, and each had its turn", async () => {
  const stuck = Array.from({ length: 20 }, (_, i) => camp({ id: `s${i}`, workspace_id: `stuck${i}` }));
  const s = sender({ due: [...stuck, camp({ id: "ready", workspace_id: "ready" })], address: (ws) => ws === "ready" });
  assert.deepEqual(await sendDue(s.deps), { sent: 3, failed: 0, finished: 1 });
  assert.equal(s.checked.length, 21);
});

test("sendDue: only so many campaigns send in one run, and the rest keep their turn", async () => {
  const due = Array.from({ length: CAMPAIGNS_PER_RUN + 5 }, (_, i) => camp({ id: `c${i}`, workspace_id: `w${i}` }));
  const s = sender({ due, contacts: people(1) });
  assert.equal((await sendDue(s.deps)).sent, CAMPAIGNS_PER_RUN);
  assert.equal(s.checked.length, CAMPAIGNS_PER_RUN);
});

// ─────────────── the inbox behind the sender (src/lib/campaignSendServer.ts) ───────────────

test("sendOne tries each email once, and tells a bad address, a full inbox and no answer apart", async () => {
  const WS = "11111111-2222-4333-8444-555555555555";
  const was = { fetch: globalThis.fetch, key: process.env.COMPOSIO_API_KEY, base: process.env.COMPOSIO_BASE_URL };
  const c = fakeComposio();
  const db = fakeDb();
  db.tables.app_connections = [{ id: "r1", workspace_id: WS, toolkit: "gmail", composio_account: c.addAccount(composioUser(WS), "gmail"), status: "active" }];
  Object.assign(process.env, { COMPOSIO_API_KEY: KEY, COMPOSIO_BASE_URL: BASE });
  globalThis.fetch = c.fetch;
  /** What sendOne throws when Composio answers this, and how many times it was asked. */
  const ask = async (status: number, body?: unknown) => {
    const before = c.calls.length;
    c.failNext.push({ path: /GMAIL_SEND_EMAIL/, status, body });
    const e = await sendOne(db as never, WS, "gmail", "ana@x.com", "Hi", "Hi").then(
      () => null,
      (x: Error & { stop?: boolean; unsure?: boolean }) => x,
    );
    assert.ok(e);
    return { kind: e.stop ? "stop" : e.unsure ? "unsure" : "refused", calls: c.calls.length - before };
  };
  const said = (error: string) => ask(200, { successful: false, error });
  try {
    await sendOne(db as never, WS, "gmail", "ana@x.com", "Hi", "Hi");
    assert.equal(c.ran.length, 1);
    assert.deepEqual(await ask(504), { kind: "unsure", calls: 1 });
    assert.deepEqual(await said("Request timed out"), { kind: "unsure", calls: 1 });
    assert.deepEqual(await ask(429), { kind: "stop", calls: 1 });
    for (const words of ["User-rate limit exceeded", "Daily user sending quota exceeded", "You have reached a limit for sending mail", "rateLimitExceeded"]) assert.equal((await said(words)).kind, "stop", words);
    for (const words of ["Invalid address: corporate@x", "Invalid To header: the operation was rejected"]) assert.equal((await said(words)).kind, "refused", words);
    assert.equal((await ask(401)).kind, "stop", "the server's own key problem is nobody's bad address");
  } finally {
    globalThis.fetch = was.fetch;
    for (const [k, v] of [["COMPOSIO_API_KEY", was.key], ["COMPOSIO_BASE_URL", was.base]] as const) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

// ─────────────── approving and testing ───────────────

const ID = "11111111-1111-4111-8111-111111111111";
function email(o: Partial<{ status: string; address: boolean; inbox: "gmail" | null; reachable: number; role: "viewer" | "editor"; userEmail: string | null }> = {}) {
  const sent: [string, string, string][] = [];
  const scheduled: [string, Record<string, unknown>][] = [];
  const deps: EmailDeps = {
    gate: async (min) => ((o.role ?? "editor") === "viewer" && min !== "viewer" ? { ok: false, status: 403, error: "Not allowed." } : { ok: true, userId: "u1", email: o.userEmail === undefined ? "owner@biz.com" : o.userEmail }),
    campaign: async (id) => (id === ID ? { id, subject: "News for {{first_name}}", body: "Hi {{first_name}}", list: "VIP", status: (o.status ?? "draft") as "draft" } : null),
    sender: async () => (o.address === false ? null : { business: "Perceptric", address: "123 Main St, Austin TX" }),
    inbox: async () => (o.inbox === undefined ? "gmail" : o.inbox),
    reachable: async () => o.reachable ?? 40,
    schedule: async (id, patch) => void scheduled.push([id, patch]),
    send: async (_app, to, subject) => void sent.push([to, subject, ""]),
    unsubscribeUrl: "https://app.test/api/unsubscribe",
    activity: async () => {},
    now: () => NOW,
  };
  return { deps, sent, scheduled };
}

test("emailAct schedules a draft for its list, and sends a test to the person", async () => {
  const s = email();
  assert.deepEqual(await emailAct({ action: "schedule", campaignId: ID, sendAt: "2027-01-09T09:00:00Z" }, s.deps), { status: 200, body: { ok: true, people: 40 } });
  assert.deepEqual(s.scheduled, [[ID, { status: "scheduled", send_at: "2027-01-09T09:00:00.000Z", from_app: "gmail", approved_by: "u1" }]]);
  assert.deepEqual(await emailAct({ action: "test", campaignId: ID }, s.deps), { status: 200, body: { ok: true, to: "owner@biz.com" } });
  assert.deepEqual(s.sent, [["owner@biz.com", "[Test] News for there", ""]]);
});

test("emailAct checks the address the law needs, the inbox, the list, the time and the role first", async () => {
  const cases: [ReturnType<typeof email>, Record<string, unknown>, number, string][] = [
    [email({ address: false }), { action: "schedule", campaignId: ID }, 409, EMAIL_MESSAGES.address],
    [email({ inbox: null }), { action: "schedule", campaignId: ID }, 409, EMAIL_MESSAGES.inbox],
    [email({ reachable: 0 }), { action: "schedule", campaignId: ID }, 409, EMAIL_MESSAGES.empty],
    [email({ status: "scheduled" }), { action: "schedule", campaignId: ID }, 409, EMAIL_MESSAGES.notDraft],
    [email(), { action: "schedule", campaignId: ID, sendAt: "2026-01-01T00:00:00Z" }, 400, EMAIL_MESSAGES.time],
    [email(), { action: "schedule", campaignId: "nope" }, 404, EMAIL_MESSAGES.campaign],
    [email({ userEmail: null }), { action: "test", campaignId: ID }, 400, EMAIL_MESSAGES.noEmail],
    [email({ role: "viewer" }), { action: "schedule", campaignId: ID }, 403, "Not allowed."],
  ];
  for (const [s, b, status, error] of cases) {
    assert.deepEqual(await emailAct(b, s.deps), { status, body: { error } }, error);
    assert.equal(s.scheduled.length + s.sent.length, 0);
  }
});

test("unsubscribePage asks first, so a mail scanner opening the link can't unsubscribe anyone", () => {
  const ask = unsubscribePage("ask", "0123456789abcdef0123456789abcdef");
  assert.match(ask, /<form method="post"><input type="hidden" name="t" value="0123456789abcdef0123456789abcdef"><button type="submit">Unsubscribe<\/button><\/form>/);
  const odd = unsubscribePage("ask", '"><script>x</script>');
  assert.match(odd, /value="[0-9a-f]*">/);
  assert.doesNotMatch(odd, /<script/);
  assert.match(unsubscribePage("done"), /You're unsubscribed\./);
  assert.match(unsubscribePage("bad"), /That link didn't work\./);
});

// ─────────────── the tools ───────────────

const WS = { id: "w1", name: "B", website: null } as ToolContext["workspace"];
const ctx = (): ToolContext => ({ workspace: WS, agent: "chief", threadId: "t1", trust: 0, emit: () => {} });

test("save_campaign and mailing_lists: drafts are saved and changed, sent ones aren't", async () => {
  const calls: string[] = [];
  const deps: CampaignToolDeps = {
    byId: async (_ws, id) => (id === ID ? { id, status: "draft", subject: "Old" } : id === "22222222-2222-4222-8222-222222222222" ? { id, status: "sent", subject: "Done" } : null),
    insert: async (ws, c) => (calls.push(`insert ${ws} ${c.subject} ${c.source}`), { id: "33333333-3333-4333-8333-333333333333" }),
    update: async (ws, id, c) => void calls.push(`update ${ws} ${id} ${c.subject}`),
    lists: async () => [{ list: "Customers", people: 212 }],
  };
  const src = campaignToolSource(deps);
  const { tools } = await src(ctx());
  assert.deepEqual(tools.map((t) => t.definition.name), ["save_campaign", "mailing_lists"]);
  const [save, lists] = tools;
  assert.match(String((await save.run({ subject: "News", body: "Hi {{first_name}}" }, ctx())).content), /^Saved the draft "News" \(id 33333333/);
  assert.match(String((await save.run({ id: ID, subject: "New", body: "x" }, ctx())).content), /^Changed the draft "New"/);
  assert.equal((await save.run({ id: "22222222-2222-4222-8222-222222222222", subject: "x", body: "y" }, ctx())).isError, true);
  assert.deepEqual(await save.run({ subject: "", body: "y" }, ctx()), { content: "Write the subject.", isError: true });
  assert.deepEqual(calls, ["insert w1 News iris", `update w1 ${ID} New`]);
  assert.equal((await lists.run({}, ctx())).content, "Customers: 212 people");
});
