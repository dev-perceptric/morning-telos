// Send waits a few seconds, so a press can be taken back. Only one reply is held at a time: a second Send lets the
// first one go at once. Pure apart from its timer, which tests pass in.
export const HOLD_MS = 5000;

export type Clock = { set: (fn: () => void, ms: number) => unknown; clear: (t: unknown) => void };
const real: Clock = { set: (fn, ms) => setTimeout(fn, ms), clear: (t) => clearTimeout(t as ReturnType<typeof setTimeout>) };

export function holder<T>(deliver: (job: T) => void, clock: Clock = real) {
  let held: { job: T; timer: unknown } | null = null;
  /** Lets the held one go now: another was sent, or the app is closing. */
  const flush = () => {
    if (!held) return;
    const { job, timer } = held;
    held = null;
    clock.clear(timer);
    deliver(job);
  };
  return {
    hold(job: T) {
      flush();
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
