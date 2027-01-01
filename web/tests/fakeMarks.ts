// How far one message's answer got, in memory (src/lib/answerOnce.ts). Shared by the channels' tests.
import type { Marks, Progress } from "../src/lib/answerOnce.ts";

export function fakeMarks<R>(at: Partial<Progress<R>> = {}) {
  const now: Progress<R> = { started: false, reply: null, sending: false, answered: false, ...at };
  const marks: Marks<R> = {
    read: async () => ({ ...now }),
    start: async () => !now.started && (now.started = true),
    keep: async (reply) => void (now.reply = reply),
    sending: async (on) => void (now.sending = on),
    answered: async () => void Object.assign(now, { answered: true, sending: false, reply: null }),
  };
  return { now, marks };
}
