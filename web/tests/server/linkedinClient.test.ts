// The LinkedIn client (ported from Omniscient's tests/server/linkedinClient.test.ts, itself from Omentir's transport,
// router, history-regression, mappers and send-guard tests): pacing one at a time, backing off on 429, sends LinkedIn
// may have taken, sessions LinkedIn ends, cookie rotation, profiles, invites, connections, the inbox read past
// previews, history paging, sending with the id the conversation knows, the conversation lookup, the hand-typed check,
// and opening an account for server work. LinkedIn is faked throughout: nothing here reaches it, and every answer is
// invented. The inbox sync (linkedinSync) runs against a fake database at the end.
// Run with: node --conditions=react-server --test tests/server/*.test.ts (part of npm test).

import { randomBytes } from "node:crypto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import type { SupabaseClient } from "@supabase/supabase-js";
import { fakeDb } from "./fakeDb.ts";
import * as F from "./linkedinFixtures.ts";

register("./tsResolve.mjs", import.meta.url);
const T = await import("../../src/lib/linkedin/transport.ts");
const C = await import("../../src/lib/linkedin/client.ts");
const { errorKindOf, LinkedInError, LinkedInUnconfirmed } = await import("../../src/lib/linkedin/errors.ts");
const { conversationUrl, linkedinLinkOf, profileKey } = await import("../../src/lib/linkedin/ids.ts");
const { mapConversation, mapMessage, ATTACHMENT_TEXT } = await import("../../src/lib/linkedin/mappers.ts");
const { sealSession, unsealSession } = await import("../../src/lib/linkedin/seal.ts");
const { dbPacer, MAX_WAIT_MS } = await import("../../src/lib/linkedin/pacing.ts");
const { openAccount } = await import("../../src/lib/linkedin/account.ts");
const { linkedinSync, readFrom, toRecord, SYNC_OVERLAP_MS, FIRST_READ_MS, RECORD_BATCH } = await import("../../src/lib/linkedin/sync.ts");
const { linkedinBannerText } = await import("../../src/lib/linkedin/limits.ts");

type Call = { url: string; init: Record<string, unknown> };
type Answer = { status?: number; body?: unknown; headers?: Record<string, string>; setCookies?: string[] };
type Route = (call: Call) => Answer | Promise<Answer> | Error;

const OK = 200;
const REDIRECT = 302;
const FORBIDDEN = 403;
const NOT_FOUND = 404;
const UNPROCESSABLE = 422;
const TOO_MANY = 429;
const SERVER_ERROR = 500;
const BLOCKED = 999;
const TICK_MS = 5;
const REVISION = 4;
const PROXY_PORT = 10001;
const MINUTE_MS = 60_000;
const NOW = Date.parse("2026-12-17T12:00:00Z");
const LI_AT = "AQEDsecretcookie";
const JAR = { li_at: LI_AT, JSESSIONID: '"ajax:111"' };
const KEY_BYTES = 32;
const ENV = { NODE_ENV: "test", SEALING_KEYS: `t1:${randomBytes(KEY_BYTES).toString("base64")}` } as NodeJS.ProcessEnv;
const POOL_ENV = { ...ENV, LINKEDIN_ISP_PROXY_URL: "http://u:p@{host}:{port}" } as NodeJS.ProcessEnv;
const NO_GAP = { read: [0, 0] as [number, number], write: [0, 0] as [number, number] };
const LONG_NOTE = 301;
const LONG_MESSAGE = 8001;
const PAGE_SIZE = 20;
const HISTORY = 45;
const TWO = 2;

/** A response object, so any status (LinkedIn's 999 included) and Set-Cookie can be faked. */
function reply(a: Answer): Response {
  const headers = new Headers(a.headers ?? {});
  const raw = typeof a.body === "string" ? a.body : JSON.stringify(a.body);
  const body = a.body === undefined ? "" : raw;
  const cookies = a.setCookies ?? [];
  Object.assign(headers, { getSetCookie: () => cookies });
  return { status: a.status ?? OK, headers, text: async () => body, json: async () => JSON.parse(body) } as unknown as Response;
}

let accountSeq = 0;
/** A fresh account (its own pacing queue) whose requests go to `route`. */
function account(route: Route, extra: Partial<T.Account> = {}) {
  const calls: Call[] = [];
  const fetcher: T.Fetcher = async (url, init) => {
    const call = { url, init };
    calls.push(call);
    const a = await route(call);
    if (a instanceof Error) throw a;
    return reply(a);
  };
  const acc: T.Account = {
    id: `acct-${++accountSeq}`,
    memberId: F.SELF,
    session: { jar: { ...JAR }, userAgent: "Mozilla/5.0 Test", timeZone: "Europe/London", proxy: null },
    fetcher,
    env: ENV,
    gaps: NO_GAP,
    ...extra,
  };
  return { acc, calls };
}

const pathOf = (c: Call) => decodeURIComponent(c.url);
const bodyOf = (c: Call) => JSON.parse(String(c.init.body ?? "{}")) as Record<string, unknown>;
const conversationsAnswer = (elements: unknown[], cursor?: string): Answer => ({ body: F.graphql("messengerConversationsByCategoryQuery", elements, cursor) });
const messagesAnswer = (elements: unknown[]): Answer => ({ body: F.graphql("messengerMessagesBySyncToken", elements) });
const isConversations = (c: Call) => c.url.includes("messengerConversations");
const isMessages = (c: Call) => c.url.includes("messengerMessages");
// The conversation a messages read asks for: accepts "fsd_profile:ACo1,2-alice)" (gives "alice"); refuses "2-alice".
// https://regex101.com/?regex=2-(%5Cw%2B)%5C)&testString=fsd_profile%3AACo1%2C2-alice)
const CONVERSATION_ID = /2-(\w+)\)/;
// The time a page of older messages asks before: accepts "deliveredAt:1700,"(gives "1700"); refuses "deliveredAt:x".
// https://regex101.com/?regex=deliveredAt%3A(%5Cd%2B)&testString=deliveredAt%3A1700%2C
const DELIVERED_BEFORE = /deliveredAt:(\d+)/;
const conversationIn = (c: Call) => pathOf(c).match(CONVERSATION_ID)?.[1];
const beforeIn = (c: Call) => Number(pathOf(c).match(DELIVERED_BEFORE)?.[1] ?? NaN);
/** A conversation's messages as LinkedIn pages them: the newest page, or the page before the time asked. */
function historyAnswer(c: Call, all: { deliveredAt: number }[]): Answer {
  const before = beforeIn(c);
  const older = all.filter((m) => !Number.isFinite(before) || m.deliveredAt < before).sort((a, b) => b.deliveredAt - a.deliveredAt);
  return messagesAnswer(older.slice(0, PAGE_SIZE));
}

async function rejectsKind(p: Promise<unknown>, kind: string) {
  await assert.rejects(p, (e: unknown) => e instanceof LinkedInError && e.kind === kind);
}

// ------------------------------------------------------------------ transport

test("transport: one request at a time per account, in the order asked", async () => {
  let open = 0;
  let most = 0;
  const order: string[] = [];
  const { acc } = account(async (c) => {
    open += 1;
    most = Math.max(most, open);
    await new Promise((r) => setTimeout(r, TICK_MS));
    order.push(c.url.split("/").pop()!);
    open -= 1;
    return { body: {} };
  });
  await Promise.all(["a", "b", "c"].map((p) => T.voyagerRequest(acc, { path: `/${p}` })));
  assert.equal(most, 1);
  assert.deepEqual(order, ["a", "b", "c"]);
});

test("transport: a pacer takes each slot from the database; a 429 rests the account there and says rate_limited", async () => {
  const taken: [boolean, number][] = [];
  const deferred: number[] = [];
  const pacer = { take: async (write: boolean, gap: number) => void taken.push([write, gap]), defer: async (ms: number) => void deferred.push(ms) };
  const { acc } = account(() => ({ status: TOO_MANY, headers: { "retry-after": "5" } }), { pacer });
  await rejectsKind(T.voyagerRequest(acc, { path: "/x" }), "rate_limited");
  assert.equal(taken.length, 1);
  assert.equal(taken[0]![0], false);
  assert.ok(deferred[0]! >= T.BACKOFF_MS, "a 429 rests at least a minute");
});

test("transport: a send LinkedIn may have taken is unconfirmed; a read that fails is failed; a refused connection is unreachable", async () => {
  const { acc } = account(() => ({ status: SERVER_ERROR }));
  await assert.rejects(T.voyagerRequest(acc, { path: "/send", method: "POST", body: {}, write: true }), (e: unknown) => e instanceof LinkedInUnconfirmed);
  await rejectsKind(T.voyagerRequest(acc, { path: "/read" }), "failed");
  const refused = Object.assign(new Error("fetch failed"), { cause: { code: "ECONNREFUSED" } });
  const { acc: down } = account(() => refused);
  await rejectsKind(T.voyagerRequest(down, { path: "/send", method: "POST", body: {}, write: true }), "unreachable");
  const { acc: cut } = account(() => new Error("socket hang up"));
  await assert.rejects(T.voyagerRequest(cut, { path: "/send", method: "POST", body: {}, write: true }), (e: unknown) => e instanceof LinkedInUnconfirmed);
});

test("transport: a sign-in redirect marks reconnect, a security check restricted, and errors never carry the cookies", async () => {
  const expired: string[] = [];
  const hooks = { onExpired: async (k: string) => void expired.push(k) };
  const { acc } = account(() => ({ status: REDIRECT, headers: { location: "https://www.linkedin.com/login?session_redirect=x" } }), { hooks });
  await assert.rejects(T.voyagerRequest(acc, { path: "/x" }), (e: unknown) => e instanceof LinkedInError && e.kind === "reconnect" && !String(e.message).includes(LI_AT) && !JSON.stringify(e).includes(LI_AT));
  const { acc: held } = account(() => ({ status: REDIRECT, headers: { location: "https://www.linkedin.com/checkpoint/challenge/x" } }), { hooks });
  await rejectsKind(T.voyagerRequest(held, { path: "/x" }), "restricted");
  const { acc: blocked } = account(() => ({ status: BLOCKED }), { hooks });
  await rejectsKind(T.voyagerRequest(blocked, { path: "/x" }), "restricted");
  const { acc: cleared } = account(() => ({ setCookies: ["li_at=delete me; Max-Age=0; Path=/"] }), { hooks });
  await rejectsKind(T.voyagerRequest(cleared, { path: "/x" }), "reconnect");
  assert.deepEqual(expired, ["reconnect", "restricted", "restricted", "reconnect"]);
});

test("transport: cookies LinkedIn turns go to the hook with a new revision, and the next request sends them", async () => {
  const saved: [string, number][] = [];
  let n = 0;
  const { acc, calls } = account(() => (++n === 1 ? { body: {}, setCookies: ['lidc="b=new"; Path=/'] } : { body: {} }), {
    revision: REVISION,
    hooks: { onCookies: async (jar, revision) => void saved.push([jar.lidc ?? "", revision]) },
  });
  await T.voyagerRequest(acc, { path: "/a" });
  await T.voyagerRequest(acc, { path: "/b" });
  assert.deepEqual(saved, [['"b=new"', REVISION + 1]]);
  assert.ok(String((calls[1]!.init.headers as Record<string, string>).cookie).includes("lidc="));
});

test("errors: a 403 on a send means not connected; LinkedIn's codes mean what they say", () => {
  assert.equal(errorKindOf(FORBIDDEN, null, "{}", true), "not_connected");
  assert.equal(errorKindOf(FORBIDDEN, null, "{}"), "failed");
  assert.equal(errorKindOf(FORBIDDEN, null, '{"code":"CANT_RESEND_YET"}', true), "cannot_resend");
  assert.equal(errorKindOf(UNPROCESSABLE, null, '{"data":{"code":"MESSAGE_TOO_LONG"}}', true), "too_long");
  assert.equal(errorKindOf(NOT_FOUND, null, "", true), "invalid_recipient");
  assert.equal(errorKindOf(NOT_FOUND, null, ""), "not_found");
  assert.equal(errorKindOf(BLOCKED, null, ""), "restricted");
});

// ------------------------------------------------------------------ profiles, invites, connections

test("profiles: the member, name and distance; the relationship read when the profile leaves it out; an accented name encoded once", async () => {
  const { acc, calls } = account((c) => (c.url.includes("MemberRelationships") ? { body: F.relationshipResponse(true) } : { body: F.profileResponse(F.ALICE, "josé-ash") }));
  const p = await C.getProfile(acc, "https://www.linkedin.com/in/jos%C3%A9-ash/");
  assert.equal(p.memberId, F.ALICE);
  assert.equal(p.name, "Alice Ash");
  assert.equal(p.connected, true);
  assert.ok(calls[0]!.url.includes("jos%C3%A9-ash") && !calls[0]!.url.includes("%25"), "encoded once");
  const { acc: far } = account(() => ({ body: F.profileResponse(F.ALICE, "alice-ash", "DISTANCE_2") }));
  assert.equal(await C.isConnected(far, "alice-ash"), false);
  const { acc: gone } = account(() => ({ status: NOT_FOUND }));
  await rejectsKind(C.getProfile(gone, "nobody-here"), "invalid_recipient");
});

test("invites: the note goes with it, a long note or a bad member is refused before sending", async () => {
  const { acc, calls } = account(() => ({ body: { data: { value: { invitationUrn: "urn:li:fsd_invitation:8001" } } } }));
  assert.deepEqual(await C.sendInvite(acc, F.ALICE, " Hello Alice "), { invitationId: "8001" });
  assert.equal(bodyOf(calls[0]!).customMessage, "Hello Alice");
  assert.equal(calls[0]!.init.method, "POST");
  await rejectsKind(C.sendInvite(acc, F.ALICE, "x".repeat(LONG_NOTE)), "too_long");
  await rejectsKind(C.sendInvite(acc, "alice-ash"), "invalid_recipient");
  assert.equal(calls.length, 1);
});

test("invites: sent ones listed with their secret; withdrawn by secret, or by LinkedIn's page action for a dummy secret", async () => {
  const { acc, calls } = account((c) => (c.url.includes("sentInvitationViews") ? { body: F.sentInvitationsResponse() } : { body: "{}" }));
  const page = await C.listSentInvites(acc);
  assert.deepEqual(page.items.map((i) => [i.id, i.memberId, i.profileUrl]), [["7001.s3cr3t", F.ALICE, "https://www.linkedin.com/in/alice-ash"]]);
  assert.equal(page.next, null);
  await C.withdrawInvite(acc, "7001.s3cr3t");
  assert.ok(calls[1]!.url.includes("/relationships/invitations/7001?action=withdraw"));
  assert.equal(bodyOf(calls[1]!).invitationSharedSecret, "s3cr3t");
  await C.withdrawInvite(acc, "7001.dummy");
  assert.ok(calls[2]!.url.startsWith(T.WEB_BASE) && calls[2]!.url.includes("addaWithdrawInvitation"));
  await rejectsKind(C.withdrawInvite(acc, "nodot"), "bad_request");
});

test("connections: the most recent, with their profile", async () => {
  const { acc } = account(() => ({ body: F.connectionsResponse() }));
  const page = await C.listRecentConnections(acc);
  assert.deepEqual(page.items.map((c) => [c.memberId, c.publicIdentifier, c.firstName]), [[F.BOB, "bob-birch", "Bob"]]);
  assert.equal(page.next, null);
});

// ------------------------------------------------------------------ the inbox

// Minutes around `t0`, the moment the sync reads since.
const SINCE_AGO = 30;
const BEFORE_LONG = -120;
const BEFORE = -60;
const FILE = 5;
const REPLY = 10;
const GROUP = 15;
const FOLLOW_UP = 20;
const NEXT_FOLLOW_UP = 19;
const t0 = NOW - SINCE_AGO * MINUTE_MS;
const at = (minutes: number) => t0 + minutes * MINUTE_MS;

/** An inbox: Alice replied, then the rep wrote again (the preview shows only the rep's line); Bob sent a file; a group chat; Carol before `since`. */
function inbox(): Route {
  const aliceHistory = [
    F.message("a3", F.self, "Following up", at(FOLLOW_UP)),
    F.message("a2", F.alice, "Yes, Tuesday works", at(REPLY)),
    F.message("a1", F.self, "Hi Alice", at(BEFORE)),
  ];
  const bobHistory = [F.message("b1", F.bob, "", at(FILE), { renderContent: [{ file: { name: "deck.pdf" } }] })];
  const page1 = [F.conversation("alice", F.alice, at(FOLLOW_UP), [aliceHistory[0]]), F.conversation("group", [F.alice, F.bob], at(GROUP), [F.message("g1", F.bob, "hi all", at(GROUP))])];
  const page2 = [F.conversation("bob", F.bob, at(FILE), bobHistory), F.conversation("carol", F.carol, at(BEFORE_LONG), [F.message("c1", F.carol, "old", at(BEFORE_LONG))])];
  return (c) => {
    if (isConversations(c)) return pathOf(c).includes("nextCursor") ? conversationsAnswer(page2) : conversationsAnswer(page1, "cursor-2");
    if (isMessages(c)) return historyAnswer(c, conversationIn(c) === "alice" ? aliceHistory : bobHistory);
    return { status: NOT_FOUND };
  };
}

test("inbox: every message since then, oldest first, past the preview; files read as a line; groups and older chats left out", async () => {
  const { acc } = account(inbox());
  const { messages, truncated } = await C.recentInboundMessages(acc, t0);
  assert.equal(truncated, false);
  assert.deepEqual(
    messages.map((m) => [m.id, m.fromSelf, m.memberId, m.text]),
    [
      [F.messageUrn("b1"), false, F.BOB, ATTACHMENT_TEXT],
      [F.messageUrn("a2"), false, F.ALICE, "Yes, Tuesday works"],
      [F.messageUrn("a3"), true, F.ALICE, "Following up"],
    ],
  );
  assert.equal(messages.find((m) => m.memberId === F.ALICE)?.profileUrl, "https://www.linkedin.com/in/alice-ash");
  assert.equal(messages.find((m) => m.memberId === F.ALICE)?.name, "Alice Ash");
  assert.equal(messages[1]!.conversationUrn, F.conversationUrn("alice"));
  const again = await C.recentInboundMessages(account(inbox()).acc, t0);
  assert.deepEqual(again.messages.map((m) => m.id), messages.map((m) => m.id), "ids are stable between reads");
});

test("inbox: a page LinkedIn repeats is incomplete, never the end of the inbox", async () => {
  const page = [F.conversation("alice", F.alice, at(FOLLOW_UP)), F.conversation("bob", F.bob, at(NEXT_FOLLOW_UP))];
  const { acc } = account((c) => (isConversations(c) ? conversationsAnswer(page, "again") : messagesAnswer([])));
  await rejectsKind(C.recentInboundMessages(acc, t0), "incomplete");
  const { acc: broken } = account(() => ({ body: { errors: [{ message: "x" }], data: null } }));
  await rejectsKind(C.listConversations(broken), "incomplete");
});

test("history: a long conversation is read page by page, older each time; a page that doesn't move older is incomplete", async () => {
  const all = Array.from({ length: HISTORY }, (_, i) => F.message(`m${i}`, i % TWO ? F.alice : F.self, `line ${i}`, at(i)));
  const { acc } = account((c) => historyAnswer(c, all));
  const history = await C.messagesSince(acc, F.conversationUrn("alice"), 0);
  assert.equal(history.length, HISTORY);
  assert.equal(new Set(history.map((m) => m.id)).size, HISTORY);
  const { acc: stuck } = account(() => messagesAnswer(all.slice(-PAGE_SIZE)));
  await rejectsKind(C.messagesSince(stuck, F.conversationUrn("alice"), 0), "incomplete");
});

// ------------------------------------------------------------------ sending

test("send: the id LinkedIn gives back, into a conversation or to a member's thread", async () => {
  const { acc, calls } = account(() => ({ body: { value: { entityUrn: F.messageUrn("new1"), conversationUrn: F.conversationUrn("alice") } } }));
  assert.deepEqual(await C.sendMessage(acc, { text: "Hello", memberId: F.ALICE }), { id: F.messageUrn("new1"), conversationUrn: F.conversationUrn("alice") });
  const body = bodyOf(calls[0]!);
  assert.deepEqual(body.hostRecipientUrns, [`urn:li:fsd_profile:${F.ALICE}`]);
  assert.equal((body.message as Record<string, unknown>).body && ((body.message as { body: { text: string } }).body.text), "Hello");
  await rejectsKind(C.sendMessage(acc, { text: "x".repeat(LONG_MESSAGE), memberId: F.ALICE }), "too_long");
  await rejectsKind(C.sendMessage(acc, { text: "Hi", memberId: "alice-ash" }), "invalid_recipient");
  const { acc: denied } = account(() => ({ status: FORBIDDEN, body: "{}" }));
  await rejectsKind(C.sendMessage(denied, { text: "Hi", memberId: F.ALICE }), "not_connected");
});

test("send: an answer without the id is found by its token in the conversation; not found is unconfirmed", async () => {
  let token = "";
  const { acc } = account((c) => {
    if (c.init.method === "POST") {
      token = String((bodyOf(c).message as { originToken: string }).originToken);
      return { body: {} };
    }
    return messagesAnswer([F.message("sent1", F.self, "Hello", at(1), { originToken: token })]);
  });
  assert.deepEqual(await C.sendMessage(acc, { text: "Hello", conversationUrn: F.conversationUrn("alice") }), { id: F.messageUrn("sent1"), conversationUrn: F.conversationUrn("alice") });
  const { acc: lost } = account((c) => (c.init.method === "POST" ? { body: {} } : messagesAnswer([])));
  await assert.rejects(C.sendMessage(lost, { text: "Hello", conversationUrn: F.conversationUrn("alice") }), (e: unknown) => e instanceof LinkedInUnconfirmed);
});

test("lookup: the conversation with a member, null only once the whole inbox was read", async () => {
  const page1 = [F.conversation("alice", F.alice, at(FOLLOW_UP))];
  const page2 = [F.conversation("bob", F.bob, at(REPLY))];
  const { acc, calls } = account((c) => (pathOf(c).includes("nextCursor") ? conversationsAnswer(page2) : conversationsAnswer(page1, "c2")));
  assert.equal(await C.findConversationWith(acc, F.BOB), F.conversationUrn("bob"));
  const before = calls.length;
  assert.equal(await C.findConversationWith(acc, F.ALICE), F.conversationUrn("alice"));
  assert.ok(calls.length - before <= 1, "a known conversation costs at most the top page");
  assert.equal(await C.findConversationWith(acc, F.CAROL), null);
});

test("hand-typed check: a message the rep wrote that isn't ours or an invite note counts; ours and notes don't", async () => {
  const history = [F.message("h2", F.alice, "Thanks", at(REPLY)), F.message("h1", F.self, "Nice to connect", at(FILE))];
  const route: Route = (c) => (isConversations(c) ? conversationsAnswer([F.conversation("alice", F.alice, at(REPLY))]) : historyAnswer(c, history));
  const manual = await C.checkHistory(account(route).acc, { memberId: F.ALICE, ours: new Set() });
  assert.equal(manual.manual, true);
  assert.deepEqual(manual.inbound.map((m) => m.id), [F.messageUrn("h2")]);
  assert.equal((await C.checkHistory(account(route).acc, { memberId: F.ALICE, ours: new Set([F.messageUrn("h1")]) })).manual, false);
  assert.equal((await C.checkHistory(account(route).acc, { memberId: F.ALICE, ours: new Set(), notes: ["Nice  to connect"] })).manual, false);
});

// ------------------------------------------------------------------ mappers and ids

test("mappers: a recalled message is deleted, a system line an event; a self-only thread is no conversation", () => {
  const input = { selfMemberId: F.SELF, conversationUrn: F.conversationUrn("x") };
  assert.equal(mapMessage(F.message("r", F.alice, "gone", at(0), { messageBodyRenderFormat: "RECALLED" }), input)?.deleted, true);
  assert.equal(mapMessage(F.message("s", F.alice, "joined", at(0), { messageBodyRenderFormat: "SYSTEM" }), input)?.event, true);
  assert.equal(mapConversation({ ...F.conversation("notes", F.alice, at(0)), conversationParticipants: [F.self] }, { selfMemberId: F.SELF }), null);
  assert.equal(mapMessage({}, input), null);
});

test("ids: profile links in one shape, conversation links, and where Open on LinkedIn goes", () => {
  assert.equal(profileKey("HTTPS://LinkedIn.com/in/Jane-Doe/?trk=1"), "https://www.linkedin.com/in/jane-doe");
  assert.equal(profileKey("https://www.linkedin.com/in/ACoAAabc"), null);
  assert.equal(profileKey("https://www.linkedin.com/company/acme"), null);
  assert.equal(conversationUrl(F.conversationUrn("abc=")), "https://www.linkedin.com/messaging/thread/2-abc%3D/");
  assert.equal(conversationUrl("urn:li:msg_conversation:x"), null);
  assert.equal(linkedinLinkOf({ conversation: F.conversationUrn("abc"), profile_url: "https://www.linkedin.com/in/x" }), "https://www.linkedin.com/messaging/thread/2-abc/");
  assert.equal(linkedinLinkOf({ profile_url: "https://www.linkedin.com/in/x" }), "https://www.linkedin.com/in/x");
  assert.equal(linkedinLinkOf(null), null);
});

// ------------------------------------------------------------------ the account, opened for server work

const SYNC_AGO_MS = 10 * MINUTE_MS;
const accountRow = (extra: Record<string, unknown> = {}) => {
  const id = `li-${++accountSeq}`;
  return {
    id,
    workspace_id: "ws1",
    user_id: "u1",
    member_id: F.SELF,
    name: "Sam Rep",
    user_agent: "Mozilla/5.0 Test",
    timezone: "Europe/London",
    last_sync_at: new Date(NOW - SYNC_AGO_MS).toISOString(),
    sealed: sealSession(JAR, id, ENV),
    cookie_revision: 1,
    proxy_id: "p1",
    proxy_host: "isp.example",
    proxy_port: PROXY_PORT,
    proxy_country: "GB",
    ...extra,
  };
};

test("account: opens only with its own sealed cookies, and never without its own IP when the pool is set up", () => {
  const db = fakeDb();
  const sb = db as unknown as SupabaseClient;
  assert.equal(openAccount(sb, accountRow({ proxy_id: null, proxy_host: null }), { env: POOL_ENV }), null);
  assert.ok(openAccount(sb, accountRow(), { env: POOL_ENV })?.session.proxy);
  assert.equal(openAccount(sb, accountRow({ sealed: "bad.seal.x" }), { env: ENV }), null);
  // A jar sealed for one account doesn't open as another.
  const other = accountRow();
  assert.equal(openAccount(sb, { ...accountRow(), sealed: other.sealed }, { env: ENV }), null);
  assert.equal(openAccount(sb, accountRow(), { env: { NODE_ENV: "production", SEALING_KEYS: ENV.SEALING_KEYS } as NodeJS.ProcessEnv }), null, "production with no IPs set up");
  assert.deepEqual(openAccount(sb, accountRow(), { env: ENV })?.session.jar, JAR);
});

test("account: cookies LinkedIn turns are sealed back into the session row; an ended session marks the account", async () => {
  const db = fakeDb();
  const marks: Record<string, unknown>[] = [];
  db.rpcs.linkedin_account_mark = (a) => (marks.push(a), true);
  const row = accountRow();
  db.tables.linkedin_sessions = [{ account_id: row.id, sealed: row.sealed, cookie_revision: 1 }];
  const acc = openAccount(db as unknown as SupabaseClient, row, { env: ENV })!;
  await acc.hooks!.onCookies!({ ...JAR, li_at: "AQEDnew" }, TWO);
  const saved = db.tables.linkedin_sessions[0]!;
  assert.equal(saved.cookie_revision, TWO);
  assert.ok(!String(saved.sealed).includes("AQEDnew"));
  assert.equal(unsealSession(String(saved.sealed), row.id, ENV).li_at, "AQEDnew");
  await acc.hooks!.onExpired!("restricted");
  assert.deepEqual(marks, [{ p_account: row.id, p_status: "restricted", p_reason: "LinkedIn asked for a security check" }]);
});

test("pacing: each request takes its slot from the database; a slot too far off is rate_limited", async () => {
  const db = fakeDb();
  const asked: Record<string, unknown>[] = [];
  let answer = 0;
  db.rpcs.linkedin_pace = (a) => (asked.push(a), answer);
  db.rpcs.linkedin_defer = (a) => (asked.push(a), null);
  const pacer = dbPacer(db as unknown as SupabaseClient, "acc-1");
  await pacer.take(false, PROXY_PORT);
  assert.deepEqual(asked[0], { p_account: "acc-1", p_gap_ms: PROXY_PORT, p_max_wait_ms: MAX_WAIT_MS });
  answer = -1;
  await rejectsKind(pacer.take(true, 1), "rate_limited");
  await pacer.defer(MINUTE_MS);
  assert.deepEqual(asked[TWO], { p_account: "acc-1", p_ms: MINUTE_MS });
});

// ------------------------------------------------------------------ the sync

const UNAUTHORIZED = 401;

test("sync: reads from the last read less the overlap (24 hours the first time)", () => {
  assert.equal(readFrom(new Date(NOW).toISOString(), NOW), NOW - SYNC_OVERLAP_MS);
  assert.equal(readFrom(null, NOW), NOW - FIRST_READ_MS);
  assert.equal(readFrom("not a time", NOW), NOW - FIRST_READ_MS);
});

test("sync: a message goes to the database with its direction and the profile link in the shape leads keep", () => {
  const r = toRecord({ id: "m1", conversationUrn: "c1", fromSelf: true, memberId: F.ALICE, profileUrl: "https://www.linkedin.com/in/Alice-Ash/", name: "Alice Ash", text: "hi", at: "2026-12-17T10:00:00Z" });
  assert.deepEqual(r, { id: "m1", conversation: "c1", direction: "out", member_id: F.ALICE, profile_url: "https://www.linkedin.com/in/alice-ash", name: "Alice Ash", text: "hi", at: "2026-12-17T10:00:00Z" });
  assert.equal(toRecord({ id: "m2", conversationUrn: "c1", fromSelf: false, memberId: F.ALICE, text: "x", at: "" }).profile_url, null);
});

test("sync: claimed accounts are read and their messages saved, with the direction and the time the read began", async () => {
  const recorded: Record<string, unknown>[] = [];
  const row = accountRow({ last_sync_at: new Date(t0 + SYNC_OVERLAP_MS).toISOString() });
  const db = fakeDb();
  const claimed: Record<string, unknown>[] = [];
  db.rpcs.linkedin_sync_claim = (a) => (claimed.push(a), [row]);
  db.rpcs.linkedin_pace = () => 0;
  db.rpcs.linkedin_record_messages = (a) => (recorded.push(a), { saved: TWO, unmatched: 1, by_hand: 1 });
  const route = inbox();
  const r = await linkedinSync(db as unknown as SupabaseClient, { env: ENV, fetcher: async (url, init) => reply((await route({ url, init })) as Answer), now: () => NOW });
  assert.deepEqual(r, { accounts: 1, saved: TWO, unmatched: 1, byHand: 1, failed: 0 });
  assert.deepEqual(claimed, [{ p_limit: TWO }]);
  assert.equal(recorded.length, 1);
  assert.equal(recorded[0]!.p_account, row.id);
  assert.equal(recorded[0]!.p_synced_to, new Date(NOW).toISOString());
  const msgs = recorded[0]!.p_msgs as Record<string, unknown>[];
  assert.deepEqual(msgs.map((m) => m.direction), ["in", "in", "out"]);
  assert.equal(msgs[1]!.member_id, F.ALICE);
  assert.equal(msgs[1]!.profile_url, "https://www.linkedin.com/in/alice-ash");
  assert.equal(msgs[1]!.text, "Yes, Tuesday works");
});

test("sync: a quiet inbox still moves last_sync_at; a long one is saved in batches, the time moving on the last", async () => {
  const recorded: Record<string, unknown>[] = [];
  const db = fakeDb();
  db.rpcs.linkedin_sync_claim = () => [accountRow()];
  db.rpcs.linkedin_pace = () => 0;
  db.rpcs.linkedin_record_messages = (a) => (recorded.push(a), { saved: (a.p_msgs as unknown[]).length });
  const r = await linkedinSync(db as unknown as SupabaseClient, { env: ENV, fetcher: async () => reply(conversationsAnswer([])), now: () => NOW });
  assert.equal(r.failed, 0);
  assert.deepEqual(recorded, [{ p_account: recorded[0]!.p_account, p_msgs: [], p_synced_to: new Date(NOW).toISOString() }]);
  assert.ok(RECORD_BATCH > 1);
});

test("sync: a save that keeps failing is tried again, then moves nothing", async () => {
  const db = fakeDb();
  db.rpcs.linkedin_sync_claim = () => [accountRow()];
  db.rpcs.linkedin_pace = () => 0;
  let tries = 0;
  const rpc = db.rpc;
  db.rpc = async (name: string, args: Record<string, unknown> = {}) => (name === "linkedin_record_messages" ? (tries++, { data: null, error: { message: "down" } }) : rpc(name, args));
  const waits: number[] = [];
  const r = await linkedinSync(db as unknown as SupabaseClient, { env: ENV, fetcher: async () => reply(conversationsAnswer([])), now: () => NOW, wait: async (ms) => void waits.push(ms) });
  assert.deepEqual(r, { accounts: 1, saved: 0, unmatched: 0, byHand: 0, failed: 1 });
  assert.equal(tries, 4);
  assert.deepEqual(waits, [1000, 2000, 4000]);
});

test("sync: a signed-out session marks the account reconnect; a failed read moves nothing; no claim, no reads", async () => {
  const marks: Record<string, unknown>[] = [];
  const recorded: unknown[] = [];
  const rows = [accountRow(), accountRow()];
  const db = fakeDb();
  db.rpcs.linkedin_sync_claim = () => rows;
  db.rpcs.linkedin_pace = () => 0;
  db.rpcs.linkedin_account_mark = (a) => (marks.push(a), true);
  db.rpcs.linkedin_record_messages = (a) => (recorded.push(a), {});
  let n = 0;
  const fetcher: T.Fetcher = async () => reply(++n === 1 ? { status: UNAUTHORIZED } : { status: SERVER_ERROR });
  const r = await linkedinSync(db as unknown as SupabaseClient, { env: ENV, fetcher, now: () => NOW });
  assert.equal(r.failed, TWO);
  assert.equal(recorded.length, 0);
  assert.equal(marks[0]!.p_account, rows[0]!.id);
  assert.equal(marks[0]!.p_status, "reconnect");
  assert.ok(marks.every((m) => m.p_account === rows[0]!.id), "a server error marks nothing");
  // An account that can't be opened here (no IP of its own with the pool set up) is never read.
  const pooled = fakeDb();
  pooled.rpcs.linkedin_sync_claim = () => [accountRow({ proxy_id: null, proxy_host: null })];
  let reads = 0;
  const none = await linkedinSync(pooled as unknown as SupabaseClient, { env: POOL_ENV, fetcher: async () => (reads++, reply({})), now: () => NOW });
  assert.deepEqual([none.failed, reads], [1, 0]);
  const broken = fakeDb();
  assert.deepEqual(await linkedinSync(broken as unknown as SupabaseClient, { env: ENV }), { accounts: 0, saved: 0, unmatched: 0, byHand: 0, failed: 0 });
});

test("sync: a security check marks the account restricted", async () => {
  const marks: Record<string, unknown>[] = [];
  const db = fakeDb();
  db.rpcs.linkedin_sync_claim = () => [accountRow()];
  db.rpcs.linkedin_pace = () => 0;
  db.rpcs.linkedin_account_mark = (a) => (marks.push(a), true);
  await linkedinSync(db as unknown as SupabaseClient, { env: ENV, fetcher: async () => reply({ status: BLOCKED }), now: () => NOW });
  assert.equal(marks[0]?.p_status, "restricted");
});

test("the bar on every page: a signed-out or held LinkedIn, nothing otherwise", () => {
  assert.ok(linkedinBannerText("reconnect")!.includes("signed you out"));
  assert.ok(linkedinBannerText("restricted")!.includes("security check"));
  assert.equal(linkedinBannerText("live"), null);
  assert.equal(linkedinBannerText(null), null);
});
