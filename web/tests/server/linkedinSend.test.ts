// One approved LinkedIn send (src/lib/linkedin/send.ts, supabase/045_linkedin_send.sql), ported from Omniscient's
// tests/server/linkedinSteps.test.ts, against a fake database and a fake LinkedIn: the invite and message happy paths,
// already connected, a reply or a hand-typed message stopping a message, a send LinkedIn may have taken never sent
// again, the caps and warm-up handed to linkedin_send_begin, work hours, the invite brake, the sender and the dry run.
// Also the work hours (hours.ts) and the brake (brake.ts) on their own. Nothing here reaches LinkedIn.
// Run with: node --conditions=react-server --test tests/server/*.test.ts (part of npm test).

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CONNECT_RECHECK_MS,
  CONNECT_WAIT_MS,
  dryRunWhy,
  fillName,
  LINKEDIN_UNKNOWN_REASON,
  linkedinGapMs,
  MAX_RECONNECT_TRIES,
  NO_PROFILE,
  pickSender,
  retryMs,
  runSend,
  type LiAccount,
  type LinkedInSender,
  type SendCtx,
  type SendLoad,
} from "../../src/lib/linkedin/send.ts";
import { invitePause, nextMondayNine } from "../../src/lib/linkedin/brake.ts";
import { inWindow, knownZone, nextInWindow, workHours } from "../../src/lib/linkedin/hours.ts";
import { LinkedInError, LinkedInUnconfirmed } from "../../src/lib/linkedin/errors.ts";
import { DEFAULT_LIMITS, warmCap } from "../../src/lib/linkedin/limits.ts";

const TUESDAY_10 = Date.parse("2026-11-03T10:00:00Z");
const TUESDAY_8 = Date.parse("2026-11-03T08:00:00Z");
const SATURDAY_10 = Date.parse("2026-11-07T10:00:00Z");
const NEXT_MONDAY_9 = Date.parse("2026-11-09T09:00:00Z");
const HOUR = 3_600_000;
const HOURS_A_DAY = 24;
const DAY = HOURS_A_DAY * HOUR;
const LONG_PAUSE_DAYS = 3;
const SIX_HOURS = 6;
const REFUSALS = 3;
const TOO_MANY = 429;
const BAD_REQUEST = 400;
const FORBIDDEN = 403;
const UNAUTHORIZED = 401;
const BUSY_INVITES = 9;
const GAP_MIN_MS = 300_000;
const GAP_MAX_MS = 480_000;
const MEMBER = "ACoAAA123";

type Call = { fn: string; args: Record<string, unknown> };

const account = (o: Partial<LiAccount> = {}): LiAccount => ({ id: "acc1", user_id: "u1", name: "Sam Rep", status: "live", limits: {}, warm_from: null, invites_paused_until: null, invite_pause_step: 0, timezone: "UTC", next_send_at: null, invites_today: 0, messages_today: 0, ...o });

type LoadOpts = { kind?: "invite" | "message"; body?: string; attempts?: number; createdAt?: number } & Partial<Omit<SendLoad, "send">>;
const load = (o: LoadOpts = {}): SendLoad => ({
  send: { id: "s1", workspace_id: "w1", lead_id: "l1", kind: o.kind ?? "invite", body: o.body ?? "Hi {{first_name}}", attempts: o.attempts ?? 0, created_at: new Date(o.createdAt ?? TUESDAY_10).toISOString() },
  lead: o.lead ?? { name: "Ana Diaz", linkedin: "https://www.linkedin.com/in/ana-diaz", member_id: null },
  live: o.live ?? true,
  mine: o.mine === undefined ? account() : o.mine,
  sticky: o.sticky ?? null,
  team: o.team ?? [],
  ours: o.ours ?? [],
  notes: o.notes ?? [],
});

/** A fake LinkedIn: what it answers, and what it was asked to send. */
function fakeLinkedIn(o: { connected?: boolean | null; manual?: boolean; inbound?: number; profileError?: Error; inviteError?: Error; messageError?: Error } = {}) {
  const sent: { kind: string; text?: string; conversation?: string }[] = [];
  const asked: { since: number }[] = [];
  const sender: LinkedInSender = {
    profile: async () => {
      if (o.profileError) throw o.profileError;
      return { memberId: MEMBER, connected: o.connected ?? false };
    },
    invite: async (_m, note) => {
      if (o.inviteError) throw o.inviteError;
      sent.push({ kind: "invite", text: note });
      return { invitationId: "inv1" };
    },
    message: async (input) => {
      if (o.messageError) throw o.messageError;
      sent.push({ kind: "message", text: input.text, conversation: input.conversationUrn });
      return { id: "msg1", conversationUrn: "conv1" };
    },
    history: async (input) => {
      asked.push({ since: input.since });
      return { conversationUrn: "conv1", manual: o.manual ?? false, inbound: o.inbound ?? 0 };
    },
  };
  return { sender, sent, asked };
}

/** The send's world: the database calls it makes and their answers, LinkedIn, and the switches. */
function ctx(o: { now?: number; li?: SendLoad; live?: boolean; begin?: Record<string, unknown>; refused?: number; noClient?: boolean; ended?: boolean; linkedin?: ReturnType<typeof fakeLinkedIn> } = {}) {
  const calls: Call[] = [];
  const notices: string[] = [];
  const li = o.linkedin ?? fakeLinkedIn();
  const answers: Record<string, (a: Record<string, unknown>) => unknown> = {
    linkedin_send_park: () => true,
    linkedin_send_end: () => o.ended ?? true,
    linkedin_send_begin: () => o.begin ?? { state: "go" },
    linkedin_send_abort: () => true,
    linkedin_invite_refused: () => o.refused ?? 1,
  };
  const now = o.now ?? TUESDAY_10;
  const c: SendCtx = {
    rpc: async (fn, args) => {
      calls.push({ fn, args });
      return { data: (answers[fn] ?? (() => null))(args), error: null };
    },
    deps: {
      live: (ws) => (o.live ?? true) && ws,
      open: async () => (o.noClient ? null : li.sender),
      notify: async (_a, text) => void notices.push(text),
    },
    now: () => now,
    rand: () => 0,
    claim: "claim1",
    load: o.li ?? load(),
  };
  const named = (fn: string) => calls.filter((x) => x.fn === fn).map((x) => x.args);
  return { c, calls, named, notices, sent: li.sent, asked: li.asked, now };
}

test("an invite goes with its note filled in, and is recorded as sent from the account", async () => {
  const w = ctx();
  assert.equal(await runSend(w.c), "sent");
  assert.deepEqual(w.sent, [{ kind: "invite", text: "Hi Ana" }]);
  const end = w.named("linkedin_send_end")[0]!;
  assert.deepEqual([end.p_status, end.p_invite_id, end.p_account, end.p_member, end.p_claim], ["sent", "inv1", "acc1", MEMBER, "claim1"]);
  assert.equal(w.named("linkedin_send_begin").length, 1, "the try is taken under the account's lock first");
});

test("a message reads the chat since it was approved, then goes into the same conversation", async () => {
  const w = ctx({ li: load({ kind: "message", body: "Thanks for connecting, {{first_name}}" }), linkedin: fakeLinkedIn({ connected: true }) });
  assert.equal(await runSend(w.c), "sent");
  assert.deepEqual(w.sent, [{ kind: "message", text: "Thanks for connecting, Ana", conversation: "conv1" }]);
  assert.deepEqual(w.asked, [{ since: TUESDAY_10 }]);
  const end = w.named("linkedin_send_end")[0]!;
  assert.deepEqual([end.p_status, end.p_message_id, end.p_conversation, end.p_account], ["sent", "msg1", "conv1", "acc1"]);
});

test("already connected: the invite isn't sent, counts as accepted, and nothing counts against the caps", async () => {
  const w = ctx({ linkedin: fakeLinkedIn({ connected: true }) });
  assert.equal(await runSend(w.c), "done");
  assert.equal(w.sent.length, 0);
  const end = w.named("linkedin_send_end")[0]!;
  assert.deepEqual([end.p_status, end.p_accepted], ["done", true]);
  assert.equal(w.named("linkedin_send_begin").length, 0);
});

test("a message the owner typed by hand, or a reply, stops it before anything is sent", async () => {
  const typed = ctx({ li: load({ kind: "message" }), linkedin: fakeLinkedIn({ connected: true, manual: true }) });
  assert.equal(await runSend(typed.c), "ended");
  const end = typed.named("linkedin_send_end")[0]!;
  assert.deepEqual([end.p_status, end.p_reason], ["stopped", "You wrote to them on LinkedIn yourself"]);
  assert.equal(typed.sent.length, 0);
  const replied = ctx({ li: load({ kind: "message" }), linkedin: fakeLinkedIn({ connected: true, inbound: 1 }) });
  await runSend(replied.c);
  assert.equal(replied.named("linkedin_send_end")[0]!.p_reason, "They replied on LinkedIn");
  assert.equal(replied.named("linkedin_send_begin").length, 0);
});

test("a message to someone not connected waits a day at a time, and fails after a week", async () => {
  const waiting = ctx({ li: load({ kind: "message" }), linkedin: fakeLinkedIn({ connected: false }) });
  assert.equal(await runSend(waiting.c), "waiting");
  assert.equal(Date.parse(waiting.named("linkedin_send_park")[0]!.p_wake as string), waiting.now + CONNECT_RECHECK_MS);
  const late = ctx({ li: load({ kind: "message", createdAt: TUESDAY_10 - CONNECT_WAIT_MS }), linkedin: fakeLinkedIn({ connected: false }) });
  assert.equal(await runSend(late.c), "ended");
  assert.equal(late.named("linkedin_send_end")[0]!.p_status, "failed");
  assert.equal(late.sent.length, 0);
});

test("a send LinkedIn may have taken is 'unknown' and is never sent again", async () => {
  const w = ctx({ linkedin: fakeLinkedIn({ inviteError: new LinkedInUnconfirmed() }) });
  assert.equal(await runSend(w.c), "ended");
  const end = w.named("linkedin_send_end")[0]!;
  assert.deepEqual([end.p_status, end.p_reason], ["unknown", LINKEDIN_UNKNOWN_REASON]);
  assert.equal(w.named("linkedin_send_abort").length, 0, "the try still counts");
  assert.equal(w.named("linkedin_send_park").length, 0);
  const odd = ctx({ li: load({ kind: "message" }), linkedin: fakeLinkedIn({ connected: true, messageError: new Error("socket hang up") }) });
  await runSend(odd.c);
  assert.equal(odd.named("linkedin_send_end")[0]!.p_status, "unknown");
});

test("caps, warm-up and the gap go to linkedin_send_begin; a full day waits for tomorrow's hours", async () => {
  const warming = ctx({ li: load({ mine: account({ warm_from: "2026-11-01" }) }) });
  await runSend(warming.c);
  const begin = warming.named("linkedin_send_begin")[0]!;
  assert.equal(begin.p_cap, warmCap(DEFAULT_LIMITS.invites_day, "2026-11-01", TUESDAY_10));
  assert.ok((begin.p_cap as number) < DEFAULT_LIMITS.invites_day);
  assert.equal(begin.p_week_cap, DEFAULT_LIMITS.invites_week);
  assert.ok((begin.p_gap_ms as number) >= GAP_MIN_MS && (begin.p_gap_ms as number) <= GAP_MAX_MS);
  assert.equal(linkedinGapMs(() => 1), GAP_MAX_MS);
  assert.equal(linkedinGapMs(() => 0), GAP_MIN_MS);
  const message = ctx({ li: load({ kind: "message" }), linkedin: fakeLinkedIn({ connected: true }) });
  await runSend(message.c);
  assert.deepEqual([message.named("linkedin_send_begin")[0]!.p_cap, message.named("linkedin_send_begin")[0]!.p_week_cap], [DEFAULT_LIMITS.messages_day, 0]);
  const full = ctx({ begin: { state: "cap" } });
  assert.equal(await runSend(full.c), "waiting");
  assert.equal(full.sent.length, 0);
  assert.equal(Date.parse(full.named("linkedin_send_park")[0]!.p_wake as string), Date.parse("2026-11-04T09:00:00Z"));
  const used = ctx({ li: load({ mine: account({ invites_today: DEFAULT_LIMITS.invites_day }) }) });
  assert.equal(await runSend(used.c), "waiting");
  assert.equal(used.named("linkedin_send_begin").length, 0, "a full day doesn't read LinkedIn at all");
  const gap = ctx({ li: load({ mine: account({ next_send_at: new Date(TUESDAY_10 + HOUR).toISOString() }) }) });
  await runSend(gap.c);
  assert.equal(Date.parse(gap.named("linkedin_send_park")[0]!.p_wake as string), TUESDAY_10 + HOUR);
  const later = ctx({ begin: { state: "later", at: new Date(TUESDAY_10 + HOUR).toISOString() } });
  assert.equal(await runSend(later.c), "waiting");
  assert.equal(later.sent.length, 0);
  assert.equal(await runSend(ctx({ begin: { state: "stopped" } }).c), "lost", "a send stopped meanwhile never goes");
});

test("only weekdays in work hours, in the account's time zone", async () => {
  const weekend = ctx({ now: SATURDAY_10 });
  assert.equal(await runSend(weekend.c), "waiting");
  assert.equal(weekend.named("linkedin_send_begin").length, 0);
  assert.equal(Date.parse(weekend.named("linkedin_send_park")[0]!.p_wake as string), NEXT_MONDAY_9);
  const early = ctx({ now: TUESDAY_8 });
  await runSend(early.c);
  assert.equal(Date.parse(early.named("linkedin_send_park")[0]!.p_wake as string), Date.parse("2026-11-03T09:00:00Z"));
  const newYork = workHours("America/New_York");
  assert.equal(inWindow(TUESDAY_10, newYork), false, "10:00 UTC is 5:00 in New York");
  assert.equal(nextInWindow(TUESDAY_10, newYork), Date.parse("2026-11-03T14:00:00Z"));
  assert.equal(knownZone("Not/AZone"), "UTC");
});

test("the invite brake: a 429 pauses invites 6 hours quietly, then 3 days or next Monday with a notice", async () => {
  const first = invitePause({ until: null, step: 0 }, TUESDAY_10, "UTC");
  assert.deepEqual([first.until, first.step, first.notify], [TUESDAY_10 + SIX_HOURS * HOUR, 1, false]);
  const second = invitePause({ until: null, step: 1 }, TUESDAY_10, "UTC");
  assert.equal(second.notify, true);
  assert.equal(second.until, Math.min(TUESDAY_10 + LONG_PAUSE_DAYS * DAY, NEXT_MONDAY_9));
  assert.equal(nextMondayNine(TUESDAY_10, "UTC"), NEXT_MONDAY_9);
  assert.equal(invitePause({ until: new Date(TUESDAY_10 + HOUR).toISOString(), step: 1 }, TUESDAY_10, "UTC").started, false, "a running pause stays as it is");
  const w = ctx({ linkedin: fakeLinkedIn({ inviteError: new LinkedInError("rate_limited", TOO_MANY) }) });
  assert.equal(await runSend(w.c), "waiting");
  assert.equal(w.named("linkedin_send_abort").length, 1, "nothing went, so nothing is counted");
  assert.equal(w.named("linkedin_invite_pause")[0]!.p_step, 1);
  assert.equal(w.notices.length, 0);
  const escalated = ctx({ li: load({ mine: account({ invite_pause_step: 1 }) }), linkedin: fakeLinkedIn({ inviteError: new LinkedInError("rate_limited", TOO_MANY) }) });
  await runSend(escalated.c);
  assert.equal(escalated.notices.length, 1);
  const paused = ctx({ li: load({ mine: account({ invites_paused_until: new Date(TUESDAY_10 + HOUR).toISOString() }) }) });
  assert.equal(await runSend(paused.c), "waiting");
  assert.equal(paused.named("linkedin_send_begin").length, 0, "a paused account doesn't read LinkedIn for invites");
  const messageWhilePaused = ctx({ li: load({ kind: "message", mine: account({ invites_paused_until: new Date(TUESDAY_10 + HOUR).toISOString() }) }), linkedin: fakeLinkedIn({ connected: true }) });
  assert.equal(await runSend(messageWhilePaused.c), "sent", "messages still go");
});

test("three refusals to send again in a day pause invites too; fewer try again later", async () => {
  const w = ctx({ refused: REFUSALS, linkedin: fakeLinkedIn({ inviteError: new LinkedInError("cannot_resend", BAD_REQUEST) }) });
  assert.equal(await runSend(w.c), "waiting");
  assert.equal(w.named("linkedin_invite_pause").length, 1);
  const once = ctx({ refused: 1, linkedin: fakeLinkedIn({ inviteError: new LinkedInError("cannot_resend", BAD_REQUEST) }) });
  await runSend(once.c);
  assert.equal(once.named("linkedin_invite_pause").length, 0);
  const park = once.named("linkedin_send_park")[0]!;
  assert.deepEqual([Date.parse(park.p_wake as string), park.p_attempts], [TUESDAY_10 + retryMs(0), 1]);
});

test("a clear refusal of the words fails, and nothing is counted", async () => {
  const w = ctx({ linkedin: fakeLinkedIn({ inviteError: new LinkedInError("too_long", BAD_REQUEST) }) });
  assert.equal(await runSend(w.c), "ended");
  assert.equal(w.named("linkedin_send_end")[0]!.p_status, "failed");
  assert.equal(w.named("linkedin_send_abort").length, 1);
});

test("a restricted account stops its sends and tells the owner; a signed-out one waits", async () => {
  const w = ctx({ linkedin: fakeLinkedIn({ inviteError: new LinkedInError("restricted", FORBIDDEN) }) });
  assert.equal(await runSend(w.c), "waiting");
  assert.equal(w.named("linkedin_account_mark")[0]!.p_status, "restricted");
  assert.equal(w.notices.length, 1);
  const out = ctx({ linkedin: fakeLinkedIn({ profileError: new LinkedInError("reconnect", UNAUTHORIZED) }) });
  assert.equal(await runSend(out.c), "waiting");
  assert.equal(out.named("linkedin_account_mark")[0]!.p_status, "reconnect");
  assert.equal(out.named("linkedin_send_begin").length, 0);
});

test("dry run: with live sending off it is skipped with what it would send, and nothing is counted", async () => {
  const w = ctx({ live: false });
  assert.equal(await runSend(w.c), "dry");
  const end = w.named("linkedin_send_end")[0]!;
  assert.deepEqual([end.p_status, end.p_reason, end.p_dry], ["skipped", dryRunWhy("invite", "Ana Diaz"), true]);
  assert.equal(w.named("linkedin_send_begin").length, 0);
  assert.equal(w.sent.length, 0);
  const off = ctx({ li: load({ kind: "message", live: false }) });
  await runSend(off.c);
  assert.equal(off.named("linkedin_send_end")[0]!.p_reason, "Dry run: would send message to Ana Diaz");
});

test("the sender: the lead's first account sticks; then the approver's; then the least busy live one", () => {
  const busy = account({ id: "a", invites_today: BUSY_INVITES });
  const quiet = account({ id: "b", invites_today: 1 });
  const out = account({ id: "c", status: "reconnect" });
  assert.equal(pickSender({ sticky: null, mine: null, team: [busy, quiet, out] })!.id, "b");
  assert.equal(pickSender({ sticky: null, mine: busy, team: [busy, quiet] })!.id, "a");
  assert.equal(pickSender({ sticky: busy, mine: quiet, team: [quiet] })!.id, "a");
  assert.equal(pickSender({ sticky: null, mine: out, team: [quiet] })!.id, "b", "a teammate sends while the approver's is out");
  assert.equal(pickSender({ sticky: null, mine: out, team: [] })!.id, "c", "else it waits for the approver's");
  assert.equal(pickSender({ sticky: null, mine: null, team: [] }), null);
});

test("a missing account waits an hour at a time, then fails; a lead with no profile is skipped", async () => {
  const w = ctx({ li: load({ mine: account({ status: "reconnect" }) }) });
  assert.equal(await runSend(w.c), "waiting");
  const park = w.named("linkedin_send_park")[0]!;
  assert.deepEqual([Date.parse(park.p_wake as string), park.p_reason, park.p_attempts], [w.now + HOUR, "Connect LinkedIn again for Sam Rep", 1]);
  const gaveUp = ctx({ li: load({ mine: null, attempts: MAX_RECONNECT_TRIES - 1 }) });
  assert.equal(await runSend(gaveUp.c), "ended");
  assert.equal(gaveUp.named("linkedin_send_end")[0]!.p_status, "failed");
  const noServer = ctx({ noClient: true });
  assert.equal(await runSend(noServer.c), "waiting");
  const none = ctx({ li: load({ lead: { name: "Ana Diaz", linkedin: null, member_id: null } }) });
  await runSend(none.c);
  assert.deepEqual([none.named("linkedin_send_end")[0]!.p_status, none.named("linkedin_send_end")[0]!.p_reason], ["skipped", NO_PROFILE]);
});

test("a send another worker already finished is lost, not counted twice", async () => {
  assert.equal(await runSend(ctx({ ended: false }).c), "lost");
});

test("{{first_name}} and {{name}} fill in; a lead with no name gets 'there'", () => {
  assert.equal(fillName("Hi {{first_name}}, {{name}}", "Ana Diaz"), "Hi Ana, Ana Diaz");
  assert.equal(fillName("Hi {{first_name}}", " "), "Hi there");
});
