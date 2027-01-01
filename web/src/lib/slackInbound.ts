// Messaging the team in Slack, step by step (src/lib/slack.ts says what it is):
//   handleSlackEvent  POST /api/slack/events. Slack calls it for each direct message to our bot, each mention, and each
//                     message in a channel our bot is in. Of those last ones only a reply in a thread the team is
//                     already in counts, when it's meant for the team (src/lib/slackListen.ts). The rest are never
//                     saved.
//                     Checks Slack's signature, finds the workspace by the Slack team and the member by their linked
//                     account, and queues one slack_in job. Slack wants an answer within 3 seconds, so anything slow
//                     comes back as `later`, for the route to run after it answered.
//   processSlack      the slack_in job. Posts "On it...", runs the team's turn, then changes that message to the answer.
// A Slack account nobody linked gets a short note pointing to Settings, and never reaches a workspace.
// Pure: the database, Slack and the turn come in as deps. The server's are in src/lib/slackServer.ts.
import type { ChatEvent } from "./agentLoop.ts";
import type { Role } from "./alerts.ts";
import { waitTurn, type WaitDeps } from "./answerOnce.ts";
import { channelTurn } from "./channelTurn.ts";
import { cutText } from "./cutText.ts";
import type { JobResult } from "./jobs.ts";
import { BOT, linkCodeIn, SLACK_IN_PER_HOUR, SLACK_THREAD_TITLE, slackAnswer, slackWords, type SlackPlace } from "./slack.ts";
import { fromSlack, isGone, SLACK_MAX_CHARS, type SlackBot, type SlackConfig, type Spot } from "./slackApi.ts";
import type { Line } from "./slackListen.ts";
import { AGENTS } from "./team.ts";
import { linkCodeHash, splitMessage } from "./telegramApi.ts";

const HOUR = 3_600_000;
const RETRY_WAITS_MS = [1000, 4000];
const why = (e: unknown) => cutText(String((e as Error)?.message ?? e), 300);

/** A connected Slack: the workspace it belongs to and our bot in it. forget: removes this install, never a newer one. */
export type SlackTeam = { workspace_id: string; bot_user: string; bot: SlackBot; forget: () => Promise<void> };
export type SlackPerson = { user_id: string; thread_id: string | null; thread_at: string | null };
export type SlackJob = { event_id: string; team_id: string; user_id: string; slack_user: string; channel: string; thread_ts: string | null; dm: boolean; body: string };

/** A thread in a channel, and the workspace its Slack belongs to. */
export type Thread = { teamId: string; workspaceId: string; channel: string; root: string };

export type EventDeps = {
  /** SLACK_*. Null means Slack is off and the route answers 503. */
  config: SlackConfig | null;
  now: () => number;
  /** The Slack a team id belongs to, or null when no workspace connected it. */
  team: (teamId: string) => Promise<SlackTeam | null>;
  person: (teamId: string, slackUser: string) => Promise<SlackPerson | null>;
  /** The member's role in the workspace, or null when they aren't in it. */
  role: (workspaceId: string, userId: string) => Promise<Role | null>;
  /** The app's chat for a channel's Slack thread, or null when the team isn't in it. */
  channelThread: (t: Thread) => Promise<string | null>;
  /** Whether a reply in that thread is meant for the team. Slow: a Claude call. */
  forTeam: (t: Thread & { chat: string }, line: Line) => Promise<boolean>;
  /** Remembers a reply that wasn't, for the next check. Never in the database. */
  aside: (t: Thread, line: Line) => void;
  /** slack_seen(): true the first time this event comes. */
  seen: (eventId: string) => Promise<boolean>;
  /** slack_link() with the code's hash. "seen" when Slack sent the event again. */
  link: (eventId: string, codeHash: string, teamId: string, slackUser: string) => Promise<string>;
  /** queue_slack(): the job's id, or null when this event is queued already. */
  queue: (workspaceId: string, ts: string, job: SlackJob) => Promise<number | null>;
  /** Runs a queued job now, unless the worker has it. */
  run: (jobId: number) => Promise<void>;
  sleep: (ms: number) => Promise<void>;
  /** Forgets a Slack that removed our app at this time. An install made after it stays. */
  uninstalled: (teamId: string, at: string) => Promise<void>;
};

/** What the route answers, and what it does after it answered. */
export type EventResult = { status: number; body: string; later?: () => Promise<void> };
const ANSWERED: EventResult = { status: 200, body: "" };

/** The parts of Slack's event this uses. https://docs.slack.dev/apis/events-api */
type Envelope = {
  type?: unknown;
  challenge?: unknown;
  team_id?: unknown;
  event_id?: unknown;
  event_time?: unknown;
  is_ext_shared_channel?: unknown;
  event?: { type?: unknown; subtype?: unknown; bot_id?: unknown; user?: unknown; text?: unknown; channel?: unknown; channel_type?: unknown; ts?: unknown; thread_ts?: unknown; files?: unknown };
};
const str = (v: unknown) => (typeof v === "string" ? v : "");

/** POST /api/slack/events, with the raw body and Slack's two signature headers. */
export async function handleSlackEvent(req: { body: string; signature: string | null; timestamp: string | null }, d: EventDeps): Promise<EventResult> {
  if (!d.config) return { status: 503, body: "Slack is not set up yet." };
  if (!fromSlack(d.config.signingSecret, req, d.now())) return { status: 401, body: "Bad or missing signature." };
  let env: Envelope;
  try {
    env = (JSON.parse(req.body) ?? {}) as Envelope;
  } catch {
    return ANSWERED;
  }
  // Slack checks the address once, when it's saved in the app's settings.
  if (env.type === "url_verification") return { status: 200, body: str(env.challenge) };
  const e = env.event;
  const teamId = str(env.team_id);
  const eventId = str(env.event_id);
  if (env.type !== "event_callback" || !e || !teamId || !eventId) return ANSWERED;
  if (e.type === "app_uninstalled") {
    if (typeof env.event_time === "number") await d.uninstalled(teamId, new Date(env.event_time * 1000).toISOString());
    return ANSWERED;
  }
  const dm = e.type === "message" && e.channel_type === "im";
  const inThread = str(e.thread_ts) || null;
  const reply = e.type === "message" && (e.channel_type === "channel" || e.channel_type === "group") && inThread !== null;
  if (!dm && !reply && e.type !== "app_mention") return ANSWERED;
  // Bots, us included, never get an answer, or two bots could talk forever. Edits, deletes and joins have a subtype.
  const files = e.subtype === "file_share" || (Array.isArray(e.files) && e.files.length > 0);
  if (e.bot_id || (e.subtype && !files && !(reply && e.subtype === "thread_broadcast"))) return ANSWERED;
  const slackUser = str(e.user);
  const channel = str(e.channel);
  const ts = str(e.ts);
  if (!slackUser || !channel || !ts) return ANSWERED;
  const team = await d.team(teamId);
  if (!team || slackUser === team.bot_user) return ANSWERED;

  /** A short note, once, even when Slack sends the event twice. In a channel only this person sees it. */
  const note = async (text: string): Promise<EventResult> => {
    if (!(await d.seen(eventId))) return ANSWERED;
    const at: Spot = { channel, thread: inThread };
    return { ...ANSWERED, later: async () => void (dm ? await team.bot.post(at, text) : await team.bot.whisper(at, slackUser, text)) };
  };

  if (!dm && !reply && env.is_ext_shared_channel === true) return note(BOT.outsiders);
  const words = slackWords(str(e.text), team.bot_user);
  if (reply) {
    // A mention comes as an app_mention too.
    if (str(e.text).includes(`<@${team.bot_user}`) || env.is_ext_shared_channel === true) return ANSWERED;
    const t: Thread = { teamId, workspaceId: team.workspace_id, channel, root: inThread };
    const chat = await d.channelThread(t);
    if (!chat || !words) return ANSWERED;
    const line: Line = { at: Number(ts) * 1000, by: slackUser, text: words };
    // Words for somebody else, or from someone who can't ask the team, are never for it. They get no note: they didn't ask.
    const person = /<[@!]/.test(str(e.text)) ? null : await d.person(teamId, slackUser);
    const role = person && (await d.role(team.workspace_id, person.user_id));
    if (!person || !role || role === "viewer") {
      d.aside(t, line);
      return ANSWERED;
    }
    // Slack has its answer by now and won't send the reply again, and nothing is saved before we know it's for the team.
    // So a hiccup is tried again here, and the person hears when it didn't work.
    const sure = async <T>(step: () => Promise<T>): Promise<T> => {
      for (const ms of RETRY_WAITS_MS) {
        try {
          return await step();
        } catch {
          await d.sleep(ms);
        }
      }
      return step();
    };
    const later = async () => {
      if (!(await sure(() => d.forTeam({ ...t, chat }, line)))) return d.aside(t, line);
      if (files) return team.bot.whisper({ channel, thread: inThread }, slackUser, BOT.textOnly);
      const job = await sure(() => d.queue(team.workspace_id, ts, { event_id: eventId, team_id: teamId, user_id: person.user_id, slack_user: slackUser, channel, thread_ts: inThread, dm: false, body: words })).catch(async (e) => {
        await team.bot.whisper({ channel, thread: inThread }, slackUser, BOT.failed);
        throw e;
      });
      if (job !== null) await d.run(job);
    };
    return { ...ANSWERED, later };
  }
  const code = dm ? linkCodeIn(words) : null;
  if (code) {
    const linked = await d.link(eventId, linkCodeHash(code), teamId, slackUser);
    if (linked === "seen") return ANSWERED;
    const text = linked === "ok" ? BOT.linked : linked === "not_allowed" ? BOT.notMember : BOT.badCode;
    return { ...ANSWERED, later: async () => void (await team.bot.post({ channel, thread: inThread }, text)) };
  }
  const person = await d.person(teamId, slackUser);
  if (!person) return note(BOT.connectFirst);
  const role = await d.role(team.workspace_id, person.user_id);
  if (!role || role === "viewer") return note(BOT.notMember);
  if (files) return note(BOT.textOnly);
  if (!words) return note(BOT.hello);
  const job = await d.queue(team.workspace_id, ts, {
    event_id: eventId,
    team_id: teamId,
    user_id: person.user_id,
    slack_user: slackUser,
    channel,
    // In a channel the answer goes in a thread under the message, so it doesn't fill the channel.
    thread_ts: inThread ?? (dm ? null : ts),
    dm,
    body: words,
  });
  return job === null ? ANSWERED : { ...ANSWERED, later: () => d.run(job) };
}

// ─────────────── the job ───────────────

export type JobDeps = WaitDeps & {
  appUrl: string;
  now: () => number;
  team: EventDeps["team"];
  person: EventDeps["person"];
  /** The member's role and sign-in email in the workspace, or null when they aren't in it. */
  member: (workspaceId: string, userId: string) => Promise<{ role: Role; email: string | null } | null>;
  /** How many messages this member sent since a time, this one included. */
  inboundSince: (userId: string, since: string) => Promise<number>;
  /** The "On it..." message of an event, once it's posted, whether the answer replaced it, and a finished answer that didn't yet. */
  replyOf: (eventId: string) => Promise<{ ts: string; answered: boolean; answer: string | null } | null>;
  setReply: (eventId: string, ts: string) => Promise<void>;
  /** Keeps the finished answer until it's in Slack. */
  setAnswer: (eventId: string, text: string) => Promise<void>;
  setAnswered: (eventId: string) => Promise<void>;
  channelThread: EventDeps["channelThread"];
  setChannelThread: (t: Thread, chat: string) => Promise<void>;
  /** Saves the chat this member's direct messages go to now. */
  setDmThread: (teamId: string, slackUser: string, threadId: string, at: string) => Promise<void>;
  startThread: (workspaceId: string, t: { id: string; title: string; createdBy: string }) => Promise<void>;
  saveMessage: (workspaceId: string, threadId: string, content: string, meta: Record<string, unknown>) => Promise<void>;
  /** Runs the team's turn. Every change waits for approval, and in a channel there are only Knowledge and words. */
  runTurn: (place: SlackPlace, workspaceId: string, threadId: string, text: string, emit: (e: ChatEvent) => void) => Promise<void>;
  newId: () => string;
  log: (message: string) => void;
};

/** The slack_in job. Once "On it..." is posted it never runs the turn twice. A finished answer is sent again until it's in Slack. */
export async function processSlack(job: { id: number; workspace_id: string | null; payload: Record<string, unknown> }, d: JobDeps): Promise<JobResult> {
  const ws = job.workspace_id;
  const p = job.payload as Partial<SlackJob>;
  if (!ws || !p.event_id || !p.team_id || !p.user_id || !p.slack_user || !p.channel || !p.body || (!p.dm && !p.thread_ts)) return { status: "failed", error: "A slack_in job needs a workspace, a member and a message." };
  const { event_id: eventId, team_id: teamId, user_id: userId, slack_user: slackUser, channel, body } = p;
  const root = p.thread_ts ?? null;
  const place: SlackPlace = p.dm ? "dm" : "channel";

  // Since this came in, the Slack may have moved to another workspace, or the person may have unlinked or left.
  const team = await d.team(teamId);
  if (!team || team.workspace_id !== ws) return { status: "done" };
  const [person, who] = await Promise.all([d.person(teamId, slackUser), d.member(ws, userId)]);
  if (person?.user_id !== userId || !who || who.role === "viewer") return { status: "done" };

  const at: Spot = { channel, thread: root };
  const started = await d.replyOf(eventId);
  let answered = false;
  /** Changes "On it..." to the answer. Safe to do again until it worked, since it's the same message each time. */
  const show = async (ts: string, text: string) => {
    const [first, ...rest] = splitMessage(text, SLACK_MAX_CHARS);
    await team.bot.update(channel, ts, first);
    answered = true;
    await d.setAnswered(eventId);
    for (const part of rest) await team.bot.post(at, part);
  };
  const broke = (e: unknown): JobResult => ({ status: answered ? "failed" : "retry", error: `Slack event ${eventId} ${answered ? "got only part of its answer" : "has an answer that isn't in Slack yet"}: ${why(e)}` });
  if (started) {
    if (started.answered) return { status: "done" };
    if (!started.answer) {
      await team.bot.update(channel, started.ts, BOT.failed);
      return { status: "done" };
    }
    return show(started.ts, started.answer).then((): JobResult => ({ status: "done" }), broke);
  }
  let reply: string;
  try {
    if ((await d.inboundSince(userId, new Date(d.now() - HOUR).toISOString())) > SLACK_IN_PER_HOUR) {
      await team.bot.post(at, BOT.tooMany);
      return { status: "done" };
    }
    reply = await team.bot.post(at, BOT.working);
  } catch (e) {
    if (!isGone(e)) throw e;
    await team.forget();
    return { status: "done" };
  }
  await d.setReply(eventId, reply);

  let text: string;
  try {
    await waitTurn(job.id, d);
    const now = d.now();
    // Read again: the message before may have started the chat.
    const me = await d.person(teamId, slackUser);
    if (me?.user_id !== userId) throw new Error("the person unlinked while it waited");
    const known = root && place === "channel" ? await d.channelThread({ teamId, workspaceId: ws, channel, root }) : null;
    const turn = await channelTurn(
      {
        workspaceId: ws,
        userId,
        body,
        meta: { user: who.email ?? userId, slack: place, by: slackUser },
        // A channel's thread stays one chat however long it goes on. Direct messages start a new chat after a long gap.
        thread: place === "channel" ? { id: known, at: new Date(now).toISOString() } : { id: me.thread_id, at: me.thread_at },
        fallbackTitle: SLACK_THREAD_TITLE,
        now,
      },
      {
        ...d,
        runTurn: (w, threadId, text, emit) => d.runTurn(place, w, threadId, text, emit),
        setThread: async (threadId, when) => {
          if (place === "dm") await d.setDmThread(teamId, slackUser, threadId, when);
          else if (!known) await d.setChannelThread({ teamId, workspaceId: ws, channel, root: root! }, threadId);
        },
      },
    );
    if (!turn.answer) throw new Error("the turn gave no answer");
    text = slackAnswer({ name: AGENTS[turn.answer.agent].god, text: turn.answer.text, approvals: turn.approvals, approvalsUrl: `${d.appUrl}/approvals` });
    await d.setAnswer(eventId, text).catch((e) => d.log(`Slack event ${eventId}: the answer wasn't saved: ${why(e)}`));
  } catch (e) {
    // The words are saved, so running the job again would run the turn twice. It fails here for staff to see.
    await team.bot.update(channel, reply, BOT.failed).catch((x) => d.log(`Slack note failed: ${why(x)}`));
    return { status: "failed", error: `Slack event ${eventId} got no answer: ${why(e)}` };
  }
  return show(reply, text).then((): JobResult => ({ status: "done" }), broke);
}
