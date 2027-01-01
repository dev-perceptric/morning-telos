// Messaging the team in Slack with fakes (src/lib/slack.ts, slackApi.ts, slackInbound.ts, slackRoutes.ts): Slack's
// signature, who gets an answer, linking, the slack_in job, and Add to Slack. Nothing reaches Slack or Supabase.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import type { ChatEvent } from "../src/lib/agentLoop.ts";
import { BOT, SLACK_BACK, SLACK_IN_PER_HOUR, slackAnswer, slackBlock, slackPlace, slackText, slackWords } from "../src/lib/slack.ts";
import { callSlack, fromSlack, installUrl, slackConfig, SlackError, tradeCode, type SlackBot, type SlackConfig } from "../src/lib/slackApi.ts";
import { handleSlackEvent, processSlack, type EventDeps, type JobDeps, type SlackJob, type SlackPerson, type SlackTeam } from "../src/lib/slackInbound.ts";
import { installRoute, linkRoute, type LinkDeps } from "../src/lib/slackRoutes.ts";
import { linkCodeHash } from "../src/lib/telegramApi.ts";

const HEX = "0123456789abcdef0123456789abcdef";
const CFG: SlackConfig = { clientId: "111.222", clientSecret: HEX, signingSecret: HEX.split("").reverse().join("") };
const WS = "11111111-2222-4333-8444-555555555555";
const OTHER_WS = "99999999-2222-4333-8444-555555555555";
const ANA = "aaaaaaaa-2222-4333-8444-000000000001";
const TEAM = "T0OURS";
const OTHER_TEAM = "T0OTHER";
const BOT_USER = "U0BOT";
const CODE = "AbC_-123AbC_-123AbC_-123AbC_-123";
const NOW = 1_766_000_000_000;

// ─────────────── the signature ───────────────

const sign = (body: string, at = NOW / 1000, secret = CFG.signingSecret) => ({ body, timestamp: String(at), signature: `v0=${createHmac("sha256", secret).update(`v0:${at}:${body}`).digest("hex")}` });

test("only what Slack signed, in the last 5 minutes, is accepted", () => {
  const good = sign("{}");
  assert.equal(fromSlack(CFG.signingSecret, good, NOW), true);
  assert.equal(fromSlack(CFG.signingSecret, { ...good, body: "{ }" }, NOW), false, "the body changed");
  assert.equal(fromSlack(CFG.signingSecret, sign("{}", NOW / 1000, HEX), NOW), false, "another secret");
  assert.equal(fromSlack(CFG.signingSecret, good, NOW + 301_000), false, "a copied request sent again later");
  assert.equal(fromSlack(CFG.signingSecret, sign("{}", NOW / 1000 + 301), NOW), false, "from the future");
  assert.equal(fromSlack(CFG.signingSecret, { ...good, signature: null }, NOW), false);
  assert.equal(fromSlack(CFG.signingSecret, { ...good, timestamp: "abc" }, NOW), false);
});

test("Slack stays off until all three keys are there and look right", () => {
  const env = { SLACK_CLIENT_ID: "111.222", SLACK_CLIENT_SECRET: HEX, SLACK_SIGNING_SECRET: HEX };
  assert.deepEqual(slackConfig(env), { clientId: "111.222", clientSecret: HEX, signingSecret: HEX });
  for (const k of Object.keys(env)) assert.equal(slackConfig({ ...env, [k]: "" }), null, k);
  assert.equal(slackConfig({ ...env, SLACK_CLIENT_ID: "xoxb-oops" }), null);
});

// ─────────────── words ───────────────

test("a message's tags become plain words, and an answer can't ping people", () => {
  assert.equal(slackWords(`<@${BOT_USER}> ask <@U123|bo> in <#C1|general> about <https://a.co|the site> &amp; 3 &lt; 5`, BOT_USER), "ask @bo in #general about the site (https://a.co) & 3 < 5");
  assert.equal(slackWords("<!here> look", BOT_USER), "@here look");
  assert.equal(slackText("Hi <!channel> and <@U123>"), "Hi &lt;!channel&gt; and &lt;@U123&gt;");
  assert.equal(slackText("## Plan\n\n- **One** thing\n- [Two](https://a.co/?q=1&r=2)"), "*Plan*\n\n• *One* thing\n• <https://a.co/?q=1&amp;r=2|Two>");
  assert.equal(slackAnswer({ name: "Telos", text: "Done", approvals: 2, approvalsUrl: "https://x.test/approvals" }), "*Telos*\nDone\n\n<https://x.test/approvals|2 changes wait for your approval>");
  assert.match(slackBlock("hi", "channel"), /everyone in it can read/);
  assert.equal(slackPlace({ slack: "nope" }), null);
});

// ─────────────── the events route ───────────────

type Sent = { how: "post" | "whisper" | "update"; to: string; text: string };
function fakeBot(sent: Sent[], fail: Partial<Record<Sent["how"], Error>> = {}): SlackBot {
  const add = (how: Sent["how"], to: string, text: string) => {
    if (fail[how]) throw fail[how];
    sent.push({ how, to, text });
  };
  return {
    post: async (s, text) => (add("post", s.thread ? `${s.channel}/${s.thread}` : s.channel, text), "99.1"),
    whisper: async (s, user, text) => add("whisper", `${s.channel}:${user}`, text),
    update: async (channel, ts, text) => add("update", `${channel}/${ts}`, text),
    revoke: async () => {},
  };
}

function events(o: Partial<EventDeps> = {}) {
  const log = { sent: [] as Sent[], queued: [] as { ws: string; job: SlackJob }[], ran: [] as number[], links: [] as string[][], removed: [] as string[], looked: [] as string[], judged: [] as string[], asides: [] as string[] };
  const seen = new Set<string>();
  const first = (id: string) => !seen.has(id) && Boolean(seen.add(id));
  const teams: Record<string, string> = { [TEAM]: WS, [OTHER_TEAM]: OTHER_WS };
  const d: EventDeps = {
    config: CFG,
    now: () => NOW,
    team: async (t) => (teams[t] ? { workspace_id: teams[t], bot_user: BOT_USER, bot: fakeBot(log.sent), forget: async () => {} } : null),
    // Ana linked her account in our Slack only.
    person: async (t, u) => (t === TEAM && u === "U0ANA" ? { user_id: ANA, thread_id: null, thread_at: null } : null),
    role: async (ws, u) => (ws === WS && u === ANA ? "editor" : null),
    // The team is in the thread 10.1, in our Slack only.
    channelThread: async (t) => (log.looked.push(t.root), t.workspaceId === WS && t.root === "10.1" ? "chat-1" : null),
    forTeam: async (t, line) => (log.judged.push(`${t.chat} ${line.by}: ${line.text}`), !/thanks/.test(line.text)),
    aside: (_, line) => void log.asides.push(`${line.by}: ${line.text}`),
    seen: async (id) => first(id),
    link: async (id, ...a) => (first(id) ? (log.links.push(a), "ok") : "seen"),
    queue: async (ws, _ts, job) => (first(job.event_id) ? (log.queued.push({ ws, job }), 7) : null),
    run: async (id) => void log.ran.push(id),
    sleep: async () => {},
    uninstalled: async (...a) => void log.removed.push(a.join(" ")),
    ...o,
  };
  const send = async (event: Record<string, unknown>, env: Record<string, unknown> = {}) => {
    const out = await handleSlackEvent(sign(JSON.stringify({ type: "event_callback", team_id: TEAM, event_id: "Ev1", event, ...env })), d);
    await out.later?.();
    return out.status;
  };
  return { d, log, send };
}
const DM = { type: "message", channel_type: "im", channel: "D1", user: "U0ANA", ts: "10.1", text: "How many leads?" };
const MENTION = { type: "app_mention", channel: "C1", user: "U0ANA", ts: "10.1", text: `<@${BOT_USER}> what are our hours?` };

test("a request Slack didn't sign gets 401 and touches nothing; Slack off is 503; the address check is echoed", async () => {
  const { d, log } = events();
  const body = JSON.stringify({ type: "event_callback", team_id: TEAM, event_id: "Ev1", event: DM });
  assert.equal((await handleSlackEvent({ ...sign(body), signature: "v0=00" }, d)).status, 401);
  assert.equal((await handleSlackEvent(sign(body), { ...d, config: null })).status, 503);
  assert.deepEqual(log.queued, []);
  assert.deepEqual(await handleSlackEvent(sign(JSON.stringify({ type: "url_verification", challenge: "abc" })), d), { status: 200, body: "abc" });
  assert.equal((await handleSlackEvent({ ...sign(JSON.stringify({ type: "url_verification", challenge: "abc" })), signature: null }, d)).status, 401);
  assert.equal((await handleSlackEvent(sign("null"), d)).status, 200);
});

test("a direct message and a mention are queued once and run right after the answer", async () => {
  const { log, send } = events();
  assert.equal(await send(DM), 200);
  await send(DM);
  assert.deepEqual(log.queued, [{ ws: WS, job: { event_id: "Ev1", team_id: TEAM, user_id: ANA, slack_user: "U0ANA", channel: "D1", thread_ts: null, dm: true, body: "How many leads?" } }]);
  assert.deepEqual(log.ran, [7], "Slack sent it twice, and it ran once");
  await send(MENTION, { event_id: "Ev2" });
  assert.deepEqual([log.queued[1].job.body, log.queued[1].job.thread_ts, log.queued[1].job.dm], ["what are our hours?", "10.1", false], "the answer goes in a thread");
  await send({ ...MENTION, ts: "11.1", thread_ts: "10.1" }, { event_id: "Ev3" });
  assert.equal(log.queued[2].job.thread_ts, "10.1");
});

test("bots, edits, plain channel messages and unknown Slacks get no answer", async () => {
  const { log, send } = events();
  await send({ ...DM, bot_id: "B1" });
  await send({ ...DM, user: BOT_USER });
  await send({ ...DM, subtype: "message_changed" });
  await send({ ...DM, channel_type: "channel", channel: "C1" });
  await send({ type: "reaction_added", user: "U0ANA" });
  await send(DM, { team_id: "T0NOBODY" });
  assert.deepEqual([log.queued, log.sent], [[], []]);
});

test("a reply in the team's own thread is answered when it's meant for the team, whoever wrote it", async () => {
  const { log, send } = events({ person: async (_t, u) => (u === "U0EVE" ? null : { user_id: u === "U0ANA" ? ANA : "bo", thread_id: null, thread_at: null }), role: async (_w, u) => (u === "bo" ? "admin" : "editor") });
  const REPLY = { type: "message", channel_type: "channel", channel: "C1", user: "U0ANA", ts: "12.1", thread_ts: "10.1", text: "what do we do" };
  let n = 0;
  const say = (e: Record<string, unknown>, env: Record<string, unknown> = {}) => send({ ...REPLY, ...e }, { event_id: `EvR${++n}`, ...env });
  await say({});
  assert.deepEqual(log.queued, [{ ws: WS, job: { event_id: "EvR1", team_id: TEAM, user_id: ANA, slack_user: "U0ANA", channel: "C1", thread_ts: "10.1", dm: false, body: "what do we do" } }]);
  assert.deepEqual([log.judged, log.ran], [["chat-1 U0ANA: what do we do"], [7]]);
  await say({ user: "U0BO", text: "and on Sundays?" });
  await say({ channel_type: "group", channel: "G1" });
  await say({ subtype: "thread_broadcast" });
  assert.deepEqual(log.queued.map((q) => q.job.slack_user), ["U0ANA", "U0BO", "U0ANA", "U0ANA"], "a coworker, a private channel, and a reply also sent to the channel");
  await say({ text: "thanks!" });
  assert.deepEqual([log.queued.length, log.asides], [4, ["U0ANA: thanks!"]], "not for the team: remembered for the next check, and not queued");
  await say({ subtype: "file_share", files: [{ id: "F1" }] });
  assert.deepEqual(log.sent, [{ how: "whisper", to: "C1:U0ANA", text: BOT.textOnly }]);
});

test("a channel's other messages never reach the check, and get no note", async () => {
  const { log, send } = events();
  const REPLY = { type: "message", channel_type: "channel", channel: "C1", user: "U0ANA", ts: "12.1", thread_ts: "10.1", text: "what do we do" };
  let n = 0;
  const say = (e: Record<string, unknown>, env: Record<string, unknown> = {}) => send({ ...REPLY, ...e }, { event_id: `EvR${++n}`, ...env });
  await say({ thread_ts: undefined });
  await say({ bot_id: "B1" });
  await say({ subtype: "message_changed" });
  await say({ text: `<@${BOT_USER}> hi` });
  await say({}, { is_ext_shared_channel: true });
  await say({ channel_type: "mpim" });
  assert.deepEqual(log.looked, [], "dropped before the thread is looked up; a mention comes as its own event");
  await say({ thread_ts: "9.1" });
  await say({}, { team_id: OTHER_TEAM });
  assert.deepEqual(log.asides, [], "nothing is remembered from other threads");
  await say({ user: "U0EVE" });
  await say({ text: "<@U0BO> what do you think?" });
  await say({ text: "<!here> look" });
  assert.deepEqual(log.asides, ["U0EVE: what do we do", "U0ANA: @someone what do you think?", "U0ANA: @here look"]);
  assert.deepEqual([log.judged, log.queued, log.sent], [[], [], []]);
});

test("one customer's linked person means nothing in another customer's Slack", async () => {
  const { log, send } = events();
  await send(DM, { team_id: OTHER_TEAM });
  assert.deepEqual(log.queued, []);
  assert.deepEqual(log.sent, [{ how: "post", to: "D1", text: BOT.connectFirst }]);
});

test("strangers, viewers and people from other companies get a note and never reach the team", async () => {
  const { log, send } = events();
  await send({ ...MENTION, user: "U0EVE" });
  await send({ ...MENTION, user: "U0EVE" });
  assert.deepEqual(log.sent, [{ how: "whisper", to: "C1:U0EVE", text: BOT.connectFirst }], "once, and only they see it");
  await send(MENTION, { event_id: "Ev2", is_ext_shared_channel: true });
  assert.equal(log.sent[1].text, BOT.outsiders);
  assert.deepEqual(log.queued, []);
  for (const role of ["viewer", null] as const) {
    const v = events({ role: async () => role });
    await v.send(DM);
    assert.deepEqual([v.log.queued, v.log.sent[0].text], [[], BOT.notMember]);
  }
});

test("files and an empty mention get a short note", async () => {
  const { log, send } = events();
  await send({ ...DM, subtype: "file_share", files: [{ id: "F1" }] });
  await send({ ...MENTION, text: `<@${BOT_USER}>` }, { event_id: "Ev2" });
  assert.deepEqual(log.sent.map((s) => s.text), [BOT.textOnly, BOT.hello]);
  assert.deepEqual(log.queued, []);
});

test("a link code works in a direct message only, and only its hash leaves the route", async () => {
  const { log, send } = events();
  await send({ ...DM, user: "U0NEW", text: `link ${CODE}` });
  await send({ ...DM, user: "U0NEW", text: `link ${CODE}` });
  assert.deepEqual(log.links, [[linkCodeHash(CODE), TEAM, "U0NEW"]]);
  assert.deepEqual(log.sent, [{ how: "post", to: "D1", text: BOT.linked }]);
  await send({ ...MENTION, user: "U0NEW", text: `<@${BOT_USER}> link ${CODE}` }, { event_id: "Ev2" });
  assert.equal(log.links.length, 1, "not in a channel, where others can read it");
  const bad = events({ link: async () => "expired" });
  await bad.send({ ...DM, text: `link ${CODE}` });
  assert.equal(bad.log.sent[0].text, BOT.badCode);
});

test("removing the app in Slack forgets that Slack", async () => {
  const { log, send } = events();
  await send({ type: "app_uninstalled" }, { event_time: NOW / 1000 });
  assert.deepEqual(log.removed, [`${TEAM} ${new Date(NOW).toISOString()}`], "only an install from before then");
});

test("a reply in the team's thread gets through a hiccup, and the person hears when it can't", async () => {
  const reply = { type: "message", channel_type: "channel", channel: "C1", user: "U0ANA", ts: "11.1", thread_ts: "10.1", text: "and on Sundays?" };
  let down = 2;
  const hiccup = <T,>(v: T) => async () => {
    if (down-- > 0) throw new Error("database away");
    return v;
  };
  const a = events({ forTeam: hiccup(true) });
  await a.send(reply);
  assert.deepEqual(a.log.ran, [7]);
  down = 2;
  const b = events({ queue: hiccup(8) });
  await b.send(reply);
  assert.deepEqual([b.log.ran, b.log.sent], [[8], []]);
  down = 99;
  const c = events({ queue: hiccup(8) });
  await assert.rejects(c.send(reply), /database away/);
  assert.deepEqual([c.log.ran, c.log.sent.map((s) => [s.how, s.text])], [[], [["whisper", BOT.failed]]]);
});

// ─────────────── the job ───────────────

function jobs(o: { team?: SlackTeam | null; person?: SlackPerson | null; role?: "editor" | "viewer" | null; count?: number; started?: { ts: string; answered: boolean; answer: string | null }; waits?: number; known?: string; fail?: Partial<Record<Sent["how"], Error>>; turn?: (emit: (e: ChatEvent) => void) => void } = {}) {
  const log = { sent: [] as Sent[], turns: [] as unknown[][], chats: [] as string[], saved: [] as Record<string, unknown>[], threads: [] as string[], removed: 0, slept: 0, reply: o.started ?? null };
  let waits = o.waits ?? 0;
  const d: JobDeps = {
    appUrl: "https://x.test",
    now: () => NOW,
    team: async () => (o.team === undefined ? { workspace_id: WS, bot_user: BOT_USER, bot: fakeBot(log.sent, o.fail), forget: async () => void log.removed++ } : o.team),
    person: async () => (o.person === undefined ? { user_id: ANA, thread_id: null, thread_at: null } : o.person),
    member: async () => (o.role === null ? null : { role: o.role ?? "editor", email: "ana@bakery.test" }),
    inboundSince: async () => o.count ?? 1,
    replyOf: async () => log.reply,
    setReply: async (_, ts) => void (log.reply = { ts, answered: false, answer: null }),
    setAnswer: async (_, text) => void (log.reply = { ...log.reply!, answer: text }),
    setAnswered: async () => void (log.reply = { ts: log.reply!.ts, answered: true, answer: null }),
    waits: async () => waits-- > 0,
    sleep: async () => void log.slept++,
    channelThread: async () => o.known ?? null,
    setChannelThread: async (t, chat) => void log.threads.push([t.teamId, t.workspaceId, t.channel, t.root, chat].join(" ")),
    setDmThread: async (...a) => void log.threads.push(a.slice(0, 3).join(" ")),
    startThread: async (_, t) => void log.chats.push(t.title),
    saveMessage: async (_ws, _t, _c, meta) => void log.saved.push(meta),
    runTurn: async (place, ws, threadId, text, emit) => {
      log.turns.push([place, ws, threadId, text]);
      (o.turn ?? ((e) => e({ type: "message", agent: "chief", text: "**12** leads" })))(emit);
    },
    newId: () => "new-chat",
    log: () => {},
  };
  const run = (p: Partial<SlackJob> = {}) =>
    processSlack({ id: 7, workspace_id: WS, payload: { event_id: "Ev1", team_id: TEAM, user_id: ANA, slack_user: "U0ANA", channel: "D1", thread_ts: null, dm: true, body: "How many leads?", ...p } }, d);
  return { log, run };
}

test("the job says On it, runs the turn, and changes that message to the answer", async () => {
  const { log, run } = jobs();
  assert.deepEqual(await run(), { status: "done" });
  assert.deepEqual(log.sent.map((s) => [s.how, s.to]), [["post", "D1"], ["update", "D1/99.1"]]);
  assert.equal(log.sent[0].text, BOT.working);
  assert.match(log.sent[1].text, /\n\*12\* leads$/);
  assert.deepEqual(log.turns, [["dm", WS, "new-chat", "How many leads?"]]);
  assert.deepEqual([log.saved, log.threads], [[{ user: "ana@bakery.test", slack: "dm", by: "U0ANA" }], [`${TEAM} U0ANA new-chat`]]);
});

test("a channel's thread is its own chat, and goes on in it", async () => {
  const c = { dm: false, channel: "C1", thread_ts: "10.1" };
  const fresh = jobs();
  await fresh.run(c);
  assert.equal(fresh.log.turns[0][0], "channel");
  assert.deepEqual(fresh.log.threads, [`${TEAM} ${WS} C1 10.1 new-chat`]);
  assert.equal(fresh.log.sent[0].to, "C1/10.1");
  const again = jobs({ known: "old-chat" });
  await again.run(c);
  assert.deepEqual([again.log.turns[0][2], again.log.chats, again.log.threads], ["old-chat", [], []]);
});

test("a job that runs again after the turn started says it failed, and never runs the team twice", async () => {
  const { log, run } = jobs({ started: { ts: "99.1", answered: false, answer: null } });
  assert.deepEqual(await run(), { status: "done" });
  assert.deepEqual([log.turns, log.sent], [[], [{ how: "update", to: "D1/99.1", text: BOT.failed }]]);
});

test("a job that runs again after its answer went out leaves the answer alone", async () => {
  const { log, run } = jobs();
  await run();
  await run();
  assert.deepEqual([log.turns.length, log.sent.length], [1, 2]);
});

test("a finished answer Slack didn't take is sent on the next try, without a second turn", async () => {
  const fail: Partial<Record<Sent["how"], Error>> = { update: new SlackError("chat.update", "fatal_error") };
  const { log, run } = jobs({ fail });
  assert.equal((await run()).status, "retry");
  delete fail.update;
  assert.deepEqual(await run(), { status: "done" });
  assert.equal(log.turns.length, 1);
  assert.match(log.sent.at(-1)!.text, /\n\*12\* leads$/);
  assert.ok(log.sent.every((s) => s.text !== BOT.failed));
});

test("a second message waits for the first one's answer, but not forever", async () => {
  const { log, run } = jobs({ waits: 3 });
  await run();
  assert.deepEqual([log.slept, log.turns.length], [3, 1]);
  const stuck = jobs({ waits: Infinity });
  assert.equal((await stuck.run()).status, "failed");
  assert.deepEqual([stuck.log.turns, stuck.log.sent[1].text], [[], BOT.failed]);
});

test("a turn that breaks or says nothing tells the person, and staff", async () => {
  for (const turn of [() => {}, () => { throw new Error("boom"); }]) {
    const { log, run } = jobs({ turn });
    assert.equal((await run()).status, "failed");
    assert.equal(log.sent[1].text, BOT.failed);
  }
});

test("nothing runs when the Slack moved to another workspace, or the person unlinked, left or is a viewer", async () => {
  for (const o of [{ team: null }, { team: { workspace_id: OTHER_WS, bot_user: BOT_USER, bot: fakeBot([]), forget: async () => {} } }, { person: null }, { person: { user_id: "someone-else", thread_id: null, thread_at: null } }, { role: null }, { role: "viewer" as const }]) {
    const { log, run } = jobs(o);
    assert.deepEqual(await run(), { status: "done" });
    assert.deepEqual([log.turns, log.sent, log.saved], [[], [], []], JSON.stringify(o));
  }
});

test("too many messages in an hour get a note; a Slack that removed us is forgotten; long answers come in parts", async () => {
  const many = jobs({ count: SLACK_IN_PER_HOUR + 1 });
  await many.run();
  assert.deepEqual([many.log.turns, many.log.sent[0].text], [[], BOT.tooMany]);
  const gone = jobs({ fail: { post: new SlackError("chat.postMessage", "token_revoked") } });
  assert.deepEqual(await gone.run(), { status: "done" });
  assert.deepEqual([gone.log.removed, gone.log.turns], [1, []]);
  await assert.rejects(jobs({ fail: { post: new SlackError("chat.postMessage", "fatal_error") } }).run(), /fatal_error/, "a hiccup before the turn is tried again");
  const long = jobs({ turn: (emit) => emit({ type: "message", agent: "chief", text: "word ".repeat(1500) }) });
  await long.run();
  assert.deepEqual(long.log.sent.map((s) => s.how), ["post", "update", "post", "post"]);
  assert.ok(long.log.sent.every((s) => s.text.length <= 3500));
});

// ─────────────── Settings, and Add to Slack ───────────────

function link(role: "viewer" | "editor" | "admin", o: Partial<LinkDeps> = {}) {
  const calls: unknown[][] = [];
  const rank = ["viewer", "editor", "admin"];
  const d: LinkDeps = {
    gate: async (min) => (rank.indexOf(role) >= rank.indexOf(min) ? { ok: true, userId: ANA, email: null } : { ok: false, status: 403, error: "Not allowed." }),
    config: CFG,
    redirectUri: "https://x.test/api/slack/callback",
    team: async () => ({ team_id: TEAM, team_name: "Bakery", app_id: "A1" }),
    isLinked: async () => false,
    startCode: async (...a) => (calls.push(a), "ok"),
    unlink: async (...a) => void calls.push(["unlink", ...a]),
    disconnect: async (...a) => void calls.push(["disconnect", ...a]),
    newCode: () => CODE,
    ...o,
  };
  return { calls, go: (action: string) => linkRoute({ workspaceId: WS, action }, d) };
}

test("installing and disconnecting take an admin, linking takes an editor, and status never holds a token", async () => {
  const admin = link("admin");
  const out = await admin.go("install");
  const url = new URL(String(out.body.url));
  assert.equal(url.origin + url.pathname, "https://slack.com/oauth/v2/authorize");
  assert.deepEqual([url.searchParams.get("scope"), url.searchParams.get("state"), out.state], ["app_mentions:read,channels:history,chat:write,groups:history,im:history", CODE, CODE]);
  assert.equal(url.href, installUrl(CFG, "https://x.test/api/slack/callback", CODE));
  assert.deepEqual(admin.calls, [["install", ANA, WS, linkCodeHash(CODE), 15]]);
  const editor = link("editor");
  for (const a of ["install", "disconnect"]) assert.equal((await editor.go(a)).status, 403, a);
  assert.deepEqual((await editor.go("link")).body, { code: `link ${CODE}` });
  const viewer = link("viewer");
  assert.equal((await viewer.go("link")).status, 403);
  assert.deepEqual((await viewer.go("status")).body, { ready: true, team: "Bakery", open: "https://slack.com/app_redirect?app=A1&team=T0OURS", linked: false });
  assert.equal((await viewer.go("toString")).status, 400);
  assert.equal((await link("admin", { config: null }).go("install")).status, 503);
});

test("Add to Slack only finishes in the browser that started it", async () => {
  const saved: unknown[][] = [];
  const INSTALL = { teamId: TEAM, teamName: "Bakery", botUser: BOT_USER, appId: "A1", token: "xoxb-1", slackUser: "U0ANA" };
  const go = (q: string, cookie: string | null, o: { trade?: "org"; save?: string } = {}) =>
    installRoute(new URLSearchParams(q), cookie, { config: CFG, trade: async () => o.trade ?? INSTALL, save: async (...a) => (saved.push(a), o.save ?? "ok") });
  assert.equal(await go(`code=c&state=${CODE}`, null), "expired", "a link someone else sent them");
  assert.equal(await go(`code=c&state=${CODE}`, "another"), "expired");
  assert.equal(await go(`error=access_denied&state=${CODE}`, CODE), "denied");
  assert.equal(await go(`code=c&state=${CODE}`, CODE, { trade: "org" }), "org");
  assert.deepEqual(saved, [], "nothing was saved");
  assert.equal(await go(`code=c&state=${CODE}`, CODE), "ok");
  assert.deepEqual(saved, [[linkCodeHash(CODE), INSTALL]]);
  for (const [word, says] of [["taken", "taken"], ["missing", "expired"], ["not_allowed", "failed"]]) assert.equal(await go(`code=c&state=${CODE}`, CODE, { save: word }), says);
  for (const w of ["ok", "taken", "expired", "denied", "org", "failed"]) assert.ok(SLACK_BACK[w].text);
});

// ─────────────── Slack's Web API ───────────────

test("a call waits when Slack says to, and an error never holds the token", async () => {
  const waits: number[] = [];
  let n = 0;
  const slow = (async () => (n++ ? Response.json({ ok: true, ts: "1.2" }) : new Response("", { status: 429, headers: { "retry-after": "3" } }))) as typeof fetch;
  assert.equal((await callSlack("chat.postMessage", {}, "Bearer xoxb-secret", { fetch: slow, sleep: async (ms) => void waits.push(ms) })).ts, "1.2");
  assert.deepEqual(waits, [3000]);
  const no = (async () => Response.json({ ok: false, error: "channel_not_found" })) as typeof fetch;
  await assert.rejects(callSlack("chat.postMessage", {}, "Bearer xoxb-secret", { fetch: no }), (e: SlackError) => e.code === "channel_not_found" && !e.message.includes("xoxb"));
});

test("trading the code needs a bot token for one Slack workspace", async () => {
  const answer = (o: Record<string, unknown>) =>
    ({ fetch: (async () => Response.json({ ok: true, access_token: "xoxb-1", bot_user_id: BOT_USER, app_id: "A1", team: { id: TEAM, name: "Bakery" }, authed_user: { id: "U0ANA" }, is_enterprise_install: false, ...o })) as typeof fetch });
  assert.deepEqual(await tradeCode(CFG, "c", "https://x.test", answer({})), { teamId: TEAM, teamName: "Bakery", botUser: BOT_USER, appId: "A1", token: "xoxb-1", slackUser: "U0ANA" });
  assert.equal(await tradeCode(CFG, "c", "https://x.test", answer({ team: null, is_enterprise_install: true })), "org");
  await assert.rejects(tradeCode(CFG, "c", "https://x.test", answer({ access_token: "xoxp-1" })), /incomplete_answer/);
});
