// One answer for one message that came from outside the app (a text, a Telegram message or an email), however often its
// job runs. The marks say how far the answer got, and each is saved before the step it guards:
//   started    the team's turn began. It never runs again for this message, so nothing is prepared twice.
//   reply      the finished answer, kept until it's sent. A job that runs again sends this one.
//   sending    the answer is on its way. Still set when a job runs again, it may have arrived, so it isn't sent again.
//   answered   it went out. There's nothing left to do.
// Pure: the marks and the sending come in as deps. The server's marks are in src/lib/answerMarks.ts.
import type { JobResult } from "./jobs.ts";

export type Progress<R> = { started: boolean; reply: R | null; sending: boolean; answered: boolean };

export type Marks<R> = {
  read: () => Promise<Progress<R>>;
  /** Marks the turn as started. False when it already was. */
  start: () => Promise<boolean>;
  keep: (reply: R) => Promise<void>;
  sending: (on: boolean) => Promise<void>;
  answered: () => Promise<void>;
};

const ERROR_CHARS = 300;
const why = (e: unknown) => String((e as Error)?.message ?? e).slice(0, ERROR_CHARS);

export type AnswerInput<R> = {
  /** Names the message in errors, like "Text 84cc...". */
  what: string;
  marks: Marks<R>;
  /** Everything up to the finished answer. Null when there's nothing to say. Runs once. */
  turn: () => Promise<R | null>;
  /** What the person gets when the turn broke, stopped with the server or said nothing. */
  failed: R;
  send: (reply: R) => Promise<void>;
  /** Whether a send that threw may still have arrived, like one that timed out. Null when the service drops a second copy itself, so sending again is safe. */
  maybeSent: ((e: unknown) => boolean) | null;
};

/** Runs the turn and sends its answer, or goes on from where the last run stopped. */
export async function answerOnce<R>(o: AnswerInput<R>): Promise<JobResult> {
  const at = await o.marks.read();
  if (at.answered) return { status: "done" };
  if (at.sending && o.maybeSent) return { status: "failed", error: `${o.what}: the server stopped while the answer was being sent, so it may not have arrived.` };
  let { reply } = at;
  let broke = "";
  if (!reply) {
    if (await o.marks.start()) {
      try {
        reply = await o.turn();
        if (!reply) broke = "the turn gave no answer";
      } catch (e) {
        broke = why(e);
      }
    } else broke = "the turn stopped partway";
    reply ??= o.failed;
    await o.marks.keep(reply);
  }
  await o.marks.sending(true);
  try {
    await o.send(reply);
  } catch (e) {
    if (o.maybeSent?.(e)) return { status: "failed", error: `${o.what}: the answer may not have arrived: ${why(e)}` };
    await o.marks.sending(false);
    return { status: "retry", error: `${o.what}: the answer wasn't sent: ${why(e)}` };
  }
  await o.marks.answered();
  return broke ? { status: "failed", error: `${o.what} got a note in place of an answer: ${broke}` } : { status: "done" };
}

// ─────────────── one at a time ───────────────

const WAIT_STEP_MS = 1500;
const MAX_WAIT_MS = 600_000;

export type WaitDeps = {
  /** True while an earlier message of the same conversation is still being answered. */
  waits: (jobId: number) => Promise<boolean>;
  sleep: (ms: number) => Promise<void>;
};

/** One message at a time in each conversation, so a second one sees the first one's answer. */
export async function waitTurn(jobId: number, d: WaitDeps): Promise<void> {
  for (let left = MAX_WAIT_MS; await d.waits(jobId); left -= WAIT_STEP_MS) {
    if (left <= 0) throw new Error("the message before it took too long");
    await d.sleep(WAIT_STEP_MS);
  }
}
