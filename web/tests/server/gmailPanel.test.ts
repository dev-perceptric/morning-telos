// The Morning Telos panel inside Gmail (src/lib/gmailPanelServer.ts), end to end: Google's tokens are signed here with
// a throwaway key, and Gmail, the database and Claude are fakes. Any other address fails the test.
// Run with: node --conditions=react-server --test tests/server/*.test.ts (part of npm test).
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { register } from "node:module";
import { beforeEach, test } from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AskClaude } from "../../src/lib/siteScan.ts";
import { fakeDb } from "./fakeDb.ts";

register("./tsResolve.mjs", import.meta.url);
const { gmailPanel } = await import("../../src/lib/gmailPanelServer.ts");
const { PANEL_MESSAGES } = await import("../../src/lib/gmailPanel.ts");

const PROJECT = "123456";
const PANEL = "https://app.test/api/gmail-panel";
const WS = "11111111-2222-4333-8444-555555555555";
const OTHER = "99999999-2222-4333-8444-555555555555";
const ANA = "aaaaaaaa-2222-4333-8444-000000000001";
const SPACE = "bbbbbbbb-2222-4333-8444-000000000001";
const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const stranger = generateKeyPairSync("rsa", { modulusLength: 2048 });

const enc = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
const token = (claims: Record<string, unknown>, key = privateKey) => {
  const s = Math.floor(Date.now() / 1000);
  const body = `${enc({ alg: "RS256", kid: "k1" })}.${enc({ iss: "https://accounts.google.com", iat: s, exp: s + 3600, email_verified: true, ...claims })}`;
  return `${body}.${sign("RSA-SHA256", Buffer.from(body), key).toString("base64url")}`;
};
const GOOGLE = { aud: PANEL, email: `service-${PROJECT}@gcp-sa-gsuiteaddons.iam.gserviceaccount.com` };
const PERSON = { aud: `${PROJECT}-abc.apps.googleusercontent.com`, email: "ana@bakery.test" };

const b64 = (s: string) => Buffer.from(s).toString("base64url");
const message = (o: { id: string; from: string; to: string; text: string; min: number; labels?: string[] }) => ({
  id: o.id,
  threadId: "t1",
  labelIds: o.labels ?? ["INBOX"],
  internalDate: String(Date.parse("2026-12-26T10:00:00Z") - o.min * 60_000),
  payload: { mimeType: "multipart/alternative", headers: [{ name: "From", value: o.from }, { name: "To", value: o.to }, { name: "Subject", value: "Cake" }, { name: "Message-ID", value: `<${o.id}@acme.com>` }], parts: [{ mimeType: "text/plain", body: { data: b64(o.text) } }, { mimeType: "text/html", body: { data: b64("<b>html</b>") } }] },
});
const fromBo = () => message({ id: "m1", from: "Bo Diaz <bo@acme.com>", to: "ana@bakery.test", text: "How much for <40> people?", min: 5 });

let thread: ReturnType<typeof message>[] = [];
let posted: { path: string; body: { raw?: string; threadId?: string; message?: { raw: string; threadId: string } } }[] = [];
let gmailCalls = 0;
const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(String(input));
  if (url.href === "https://www.googleapis.com/oauth2/v3/certs") return Response.json({ keys: [{ ...publicKey.export({ format: "jwk" }), kid: "k1" }] });
  assert.equal(url.origin, "https://gmail.googleapis.com", url.href);
  gmailCalls++;
  const h = new Headers(init?.headers);
  assert.deepEqual([h.get("authorization"), h.get("x-goog-gmail-access-token")], ["Bearer user-token", "open-email-token"]);
  const path = url.pathname.replace("/gmail/v1/users/me/", "");
  if (init?.method === "POST") {
    posted.push({ path, body: JSON.parse(String(init.body)) });
    return Response.json({ id: "sent1" });
  }
  return Response.json(path.startsWith("messages/") ? { id: "m1", threadId: "t1" } : { messages: thread });
}) as typeof fetch;

let asked: { system: string; user: string }[] = [];
const claude: AskClaude = async (r) => {
  asked.push(r);
  return { text: r.system.startsWith("You are Irene") ? JSON.stringify({ answer: "I'd send <prices> today." }) : JSON.stringify({ body: "Hi Bo, it's [price]. Ana" }), stopReason: "end_turn", model: r.model, usage: { input_tokens: 10, output_tokens: 10 } };
};

let db: ReturnType<typeof fakeDb>;
let staff = "ana@telos.test";
beforeEach(() => {
  thread = [fromBo()];
  posted = [];
  asked = [];
  gmailCalls = 0;
  staff = "ana@telos.test";
  db = fakeDb({}, { autoId: ["space_items"] });
  const box = (o: Record<string, unknown>) => ({ id: "b1", workspace_id: WS, user_id: ANA, toolkit: "gmail", composio_account: "ca_1", address: "ana@bakery.test", status: "active", organize: true, drafts: true, voice: "Short.", labels: {}, failures: 0, updated_at: "2026-12-26", ...o });
  Object.assign(db.tables, {
    workspaces: [{ id: WS, name: "Ana's Bakery", plan: "internal", status: "active", trial_ends_at: null, period_start: null }],
    workspace_members: [{ workspace_id: WS, user_id: ANA, role: "owner" }],
    mailboxes: [box({})],
    mail_threads: [{ mailbox_id: "b1", external_id: "t1", label: "reply", summary: "Asks for a price.", person_name: "Bo Diaz", person_email: "bo@acme.com", subject: "Cake", draft_state: "none", url: "https://mail.google.com/x", last_at: "2026-12-26" }, { mailbox_id: "b2", external_id: "t9", label: "reply", summary: "", person_name: "Someone else's", person_email: "", subject: "Private", draft_state: "none", url: null, last_at: "2026-12-26" }],
    spaces: [{ id: SPACE, workspace_id: WS, name: "Acme", about: "Orders pastries.", domain: "acme.com", emails: [], updated_at: "2026-12-01" }, { id: "s2", workspace_id: OTHER, name: "Not ours", about: "", domain: "acme.com", emails: [], updated_at: "2026-12-26" }],
    space_items: [{ id: "i1", workspace_id: WS, space_id: SPACE, kind: "todo", title: "Send prices", body: "", who: "Ana", done: false, at: "2026-12-20T00:00:00Z" }],
    knowledge_docs: [],
    ai_usage: [],
  });
  db.rpcs.space_meetings = () => [];
  db.rpcs.space_leads = () => [];
  db.rpcs.ai_spend = () => 0;
});

const client = () => ({ ...db, auth: { admin: { getUserById: async () => ({ data: { user: { id: ANA, email: "ana@telos.test", email_confirmed_at: "2026-01-01", user_metadata: { name: "Ana Lee" } } } }) } } }) as unknown as SupabaseClient;
const logs: string[] = [];
type Out = { action?: { navigations: { pushCard: unknown }[] }; renderActions?: { action: { navigations?: { updateCard: unknown }[]; notification?: { text: string } } } };
async function call(o: { act?: string; params?: Record<string, string>; forms?: Record<string, string>; home?: boolean; google?: string; person?: string; project?: string } = {}) {
  const body = {
    commonEventObject: { parameters: { ...(o.act ? { do: o.act } : {}), ...o.params }, formInputs: Object.fromEntries(Object.entries(o.forms ?? {}).map(([k, v]) => [k, { stringInputs: { value: [v] } }])) },
    authorizationEventObject: { userOAuthToken: "user-token", userIdToken: o.person ?? token(PERSON) },
    ...(o.home ? {} : { gmail: { messageId: "m1", accessToken: "open-email-token" } }),
  };
  const res = await gmailPanel(new Request(PANEL, { method: "POST", headers: { Authorization: `Bearer ${o.google ?? token(GOOGLE)}` }, body: JSON.stringify(body) }), { db: client(), project: o.project ?? PROJECT, links: { app: "https://app.test", panel: PANEL }, staff, log: (m) => void logs.push(m), fetch: fetcher, claude });
  const out = (await res.json()) as Out;
  return { status: res.status, card: JSON.stringify(out.action?.navigations[0].pushCard ?? out.renderActions?.action.navigations?.[0].updateCard ?? null), notice: out.renderActions?.action.notification?.text ?? "" };
}

test("only Google's calls for our own add-on get in", async () => {
  const s = Math.floor(Date.now() / 1000);
  for (const [why, google] of Object.entries({
    "no token": "",
    "signed by someone else": token(GOOGLE, stranger.privateKey),
    "another project's add-on": token({ ...GOOGLE, email: "service-999@gcp-sa-gsuiteaddons.iam.gserviceaccount.com" }),
    "made for another address": token({ ...GOOGLE, aud: "https://evil.test/api/gmail-panel" }),
    "run out": token({ ...GOOGLE, exp: s - 600 }),
    "another issuer": token({ ...GOOGLE, iss: "https://evil.test" }),
  }))
    assert.equal((await call({ google })).status, 401, why);
  assert.equal((await call({ project: "" })).status, 404, "off until the project is set");
  assert.equal(gmailCalls, 0);
});

test("whose panel it is comes from their Google token, and only a staff person who connected that Gmail sees anything", async () => {
  assert.match((await call({ person: token({ ...PERSON, aud: "999-x.apps.googleusercontent.com" }) })).card, /didn't tell us who you are/);
  assert.match((await call({ person: token(PERSON, stranger.privateKey) })).card, /didn't tell us who you are/);
  assert.match((await call({ person: token({ ...PERSON, email: "eve@evil.test" }) })).card, /Connect this Gmail in Morning Telos first/);
  staff = "";
  assert.match((await call()).card, /isn't open to everyone yet/);
  staff = "ana@telos.test";
  db.tables.mailboxes.push({ ...db.tables.mailboxes[0], id: "b2", workspace_id: OTHER, user_id: "someone-else" });
  assert.match((await call()).card, /More than one person connected this Gmail/);
  assert.equal(gmailCalls, 0);
});

test("home lists what this person has to answer, and nobody else's email", async () => {
  const { card } = await call({ home: true });
  assert.match(card, /1 to reply to/);
  assert.match(card, /Bo Diaz/);
  assert.doesNotMatch(card, /Private/);
});

test("an open email shows its label, its client's Space from this workspace, and a button to write a reply", async () => {
  const { card } = await call();
  for (const has of ["Bo Diaz", "To reply", "Asks for a price.", "Space: Acme", "Orders pastries.", "Send prices", "Write a reply", "Ask Irene"]) assert.ok(card.includes(has), has);
  assert.doesNotMatch(card, /Not ours/);
  thread.push(message({ id: "d1", from: "ana@bakery.test", to: "bo@acme.com", text: "draft", min: 1, labels: ["DRAFT"] }));
  const drafted = (await call()).card;
  assert.match(drafted, /A reply draft is in this thread/);
  assert.doesNotMatch(drafted, /Write a reply/);
});

test("write: the draft shows with its blank, nothing goes out, and Send refuses while the blank is there", async () => {
  const { card } = await call({ act: "write" });
  assert.match(card, /Hi Bo, it's \[price\]\. Ana/);
  assert.match(card, /To bo@acme\.com/);
  assert.equal((await call({ act: "send", params: { answers: "m1" }, forms: { body: "It's [price]." } })).notice, "Fill in [price] before you send.");
  assert.equal((await call({ act: "send", params: { answers: "m1" }, forms: { body: " " } })).notice, PANEL_MESSAGES.empty);
  assert.equal(posted.length, 0);
  assert.equal(db.tables.ai_usage.length, 1, "the draft is metered");
});

test("send: what's in the box goes to that person in the same thread, once", async () => {
  const send = () => call({ act: "send", params: { answers: "m1" }, forms: { body: "Hi Bo, it's $80. Olé!" } });
  assert.equal((await send()).notice, "Sent to bo@acme.com.");
  assert.deepEqual([posted.length, posted[0].path, posted[0].body.threadId], [1, "messages/send", "t1"]);
  const mime = Buffer.from(posted[0].body.raw!, "base64url").toString();
  assert.match(mime, /^To: bo@acme\.com\r\nSubject: Re: Cake\r\nIn-Reply-To: <m1@acme\.com>\r\nReferences: <m1@acme\.com>\r\n/);
  assert.equal(Buffer.from(mime.split("\r\n\r\n")[1], "base64").toString(), "Hi Bo, it's $80. Olé!");
  // Pressed again: my own reply is the newest message now.
  thread.push(message({ id: "m2", from: "ana@bakery.test", to: "bo@acme.com", text: "sent", min: 1, labels: ["SENT"] }));
  assert.equal((await send()).notice, PANEL_MESSAGES.moved);
  assert.equal(posted.length, 1);
});

test("save: the same reply becomes a draft, blanks and all", async () => {
  assert.equal((await call({ act: "save", params: { answers: "m1" }, forms: { body: "It's [price]." } })).notice, PANEL_MESSAGES.saved);
  assert.deepEqual([posted[0].path, posted[0].body.message!.threadId], ["drafts", "t1"]);
});

test("ask: Irene answers from the email and the Space, and her words can't add HTML", async () => {
  const { card } = await call({ act: "ask", forms: { question: "What should I do?" } });
  assert.match(card, /I'd send &lt;prices&gt; today\./);
  assert.match(asked[0].system, /Space: Acme/);
  assert.match(asked[0].user, /How much for <40> people\?/);
  assert.equal(posted.length, 0);
});

test("share and to-dos change only this client's Space, and an email is added once", async () => {
  assert.equal((await call({ act: "share" })).notice, "Added to Acme.");
  await call({ act: "share" });
  const emails = db.tables.space_items.filter((i) => i.kind === "email");
  assert.deepEqual(emails.map((i) => [i.workspace_id, i.space_id, i.title, i.body, i.created_by]), [[WS, SPACE, "Cake", "Asks for a price.", ANA]]);
  db.tables.space_items.push({ id: "theirs", workspace_id: OTHER, space_id: "s2", kind: "todo", title: "x", done: false, at: "2026-12-20" });
  await call({ act: "todo", params: { id: "theirs" } });
  assert.equal(db.tables.space_items.find((i) => i.id === "theirs")!.done, false);
  assert.doesNotMatch((await call({ act: "todo", params: { id: "i1" } })).card, /Send prices/);
});

test("a viewer reads, but can't write, send, ask or change anything", async () => {
  db.tables.workspace_members[0].role = "viewer";
  assert.doesNotMatch((await call()).card, /Write a reply|Ask Irene|Add to Space/);
  for (const act of ["write", "send", "save", "ask", "share", "todo"]) assert.equal((await call({ act, params: { answers: "m1", id: "i1" }, forms: { body: "x", question: "x" } })).notice, PANEL_MESSAGES.viewer, act);
  assert.equal(posted.length + asked.length, 0);
});

test("out of credits says so, and nothing about the email is logged when something breaks", async () => {
  db.tables.workspaces[0].plan = "starter";
  db.rpcs.ai_spend = () => 999;
  assert.match((await call({ act: "write" })).notice, /AI credits/);
  thread = [];
  assert.match((await call()).card, /didn't work/);
  for (const l of logs) assert.doesNotMatch(l, /people|acme|token/);
});

test("the add-on asks Google for the open email only, never the whole inbox", () => {
  const d = JSON.parse(readFileSync(new URL("../../gmail/deployment.json", import.meta.url), "utf8")) as { oauthScopes: string[]; addOns: { gmail: { contextualTriggers: { onTriggerFunction: string }[] }; common: { homepageTrigger: { runFunction: string } } } };
  assert.deepEqual(d.oauthScopes.map((s) => s.split("/").at(-1)), ["userinfo.email", "gmail.addons.execute", "gmail.addons.current.message.readonly", "gmail.addons.current.action.compose"]);
  assert.equal(d.addOns.gmail.contextualTriggers[0].onTriggerFunction, d.addOns.common.homepageTrigger.runFunction);
});
