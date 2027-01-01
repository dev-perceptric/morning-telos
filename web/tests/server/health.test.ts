// GET /api/health tells the watchdog whether the job worker still runs, and a worker run that reaches the queue marks it.
// Run with: node --conditions=react-server --test tests/server/*.test.ts (part of npm test).

import assert from "node:assert/strict";
import { register } from "node:module";
import { test } from "node:test";
import { fakeDb } from "./fakeDb.ts";
import { auth } from "./stubs/serverAuth.ts";

register("./tsResolve.mjs", import.meta.url);

process.env.CRON_SECRET = "test-cron-secret-789";
const worker = await import("../../src/app/api/worker/route.ts");
const { GET } = await import("../../src/app/api/health/route.ts");
const { markWorkerTick, WORKER_LATE_MS, workerState } = await import("../../src/lib/workerTick.ts");

const tick = () => worker.POST(new Request("https://app.test/api/worker", { method: "POST", headers: { Authorization: "Bearer test-cron-secret-789" } }));

test("the worker counts as stopped 10 minutes after its last run, or after the server started", () => {
  const now = Date.now();
  markWorkerTick(0);
  assert.equal(workerState(now, now - WORKER_LATE_MS), "ok");
  assert.equal(workerState(now, now - WORKER_LATE_MS - 1), "stopped");
  markWorkerTick(now - 1000);
  assert.equal(workerState(now, 0), "ok");
});

test("only a worker run that reaches the job queue counts", async () => {
  const day = Date.now() - 86_400_000;
  const db = fakeDb();
  auth.db = db;
  markWorkerTick(0);
  assert.equal((await tick()).status, 500, "no claim_jobs: the queue is out of reach");
  assert.equal(workerState(Date.now(), day), "stopped");
  db.rpcs.claim_jobs = () => [];
  assert.equal((await tick()).status, 200);
  assert.equal(workerState(Date.now(), day), "ok");
  const res = GET();
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.deepEqual(await res.json(), { worker: "ok" });
});
