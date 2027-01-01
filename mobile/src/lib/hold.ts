// Send waits a few seconds, so a press can be taken back. Only one reply is held at a time: a second Send lets the
// first one go at once. Pure apart from its timer, which tests pass in.
export const HOLD_MS = 5000;

export type Clock = { set: (fn: () => void, ms: number) => unknown; clear: (t: unknown) => void };
const real: Clock = { set: (fn, ms) => setTimeout(fn, ms), clear: (t) => clearTimeout(t as ReturnType<typeof setTimeout>) };

/** `deliver` sends one. It answers false when that didn't work. */
export function holder<T>(deliver: (job: T) => unknown, clock: Clock = real) {
  let held: { job: T; timer: unknown } | null = null;
  const going = new Set<unknown>();
  /** Lets the held one go now: another was sent, or the app is closing. True once everything on its way got there. */
  const flush = async () => {
    if (held) {
      const { job, timer } = held;
      held = null;
      clock.clear(timer);
      const sending = deliver(job);
      going.add(sending);
      void Promise.resolve(sending).finally(() => going.delete(sending));
    }
    return (await Promise.all(going)).every((ok) => ok !== false);
  };
  return {
    hold(job: T) {
      void flush();
      held = { job, timer: clock.set(flush, HOLD_MS) };
    },
    /** Takes it back. Null when it already went. */
    undo(): T | null {
      if (!held) return null;
      const { job, timer } = held;
      held = null;
      clock.clear(timer);
      return job;
    },
    flush,
  };
}

const before = new Set<() => Promise<boolean>>();
/** Something to finish while the person can still send. Returns a way to take it back. */
export function beforeSignOut(finish: () => Promise<boolean>) {
  before.add(finish);
  return () => void before.delete(finish);
}

/** Signs out: a held reply goes first, then this phone's alerts, then the sign-in. Throws when the reply didn't go. */
export async function leave(forgetPhone: () => Promise<unknown>, signOut: () => Promise<unknown>) {
  const sent = await Promise.all([...before].map((finish) => finish()));
  if (sent.includes(false)) throw new Error("Your last reply didn't send. It's still in your inbox here. Send it again, or sign out without it.");
  await forgetPhone().catch(() => {});
  await signOut();
}
