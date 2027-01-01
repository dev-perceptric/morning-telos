// When the job worker last ran, for the watchdog (deploy/watchdog.sh) through GET /api/health. The cron service calls
// /api/worker every minute, and it marks each time it reached the job queue. Kept in memory on globalThis, which the
// worker's route and the health route share. A server that just started counts from its start.

/** No run for this long means the worker stopped. One run can take almost 5 minutes, so a busy one isn't late yet. */
export const WORKER_LATE_MS = 10 * 60_000;

const shared = globalThis as typeof globalThis & { __workerTick?: number };

export const markWorkerTick = (now = Date.now()) => void (shared.__workerTick = now);

export function workerState(now = Date.now(), startedAt = Date.now() - process.uptime() * 1000): "ok" | "stopped" {
  return now - Math.max(shared.__workerTick ?? 0, startedAt) > WORKER_LATE_MS ? "stopped" : "ok";
}
