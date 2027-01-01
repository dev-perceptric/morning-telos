// Meeting notes on the server: POST /api/meetings/upload and the worker's meeting_sync job, with a fake database, a
// fake Composio, a fake Claude and a fake file host behind globalThis.fetch. Any other address fails the test, so
// nothing reaches Composio, Anthropic, Deepgram or Supabase.
// Run with: node --conditions=react-server --test tests/server/*.test.ts (part of npm test).

import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { register } from "node:module";
import { beforeEach, test } from "node:test";
import { BASE, KEY } from "../fakeComposio.ts";
import { fakeDb } from "./fakeDb.ts";
import { auth } from "./stubs/serverAuth.ts";

register("./tsResolve.mjs", import.meta.url);

// Fake settings, only for this test process.
process.env.COMPOSIO_API_KEY = KEY;
process.env.COMPOSIO_BASE_URL = BASE;
process.env.ANTHROPIC_API_KEY = "sk-ant-test-not-real";
delete process.env.DEEPGRAM_API_KEY;

const OK = 200;
const NOT_READY = 503;
const NOT_FOUND = 404;
const FORBIDDEN = 403;
const TOKENS = 100;
const BASE_CAP = 50;
const HOURS_AGO = 2;
const MS_PER_HOUR = 3_600_000;

const NOTES = {
  title: "Pricing call with Bo",
  summary: "Bo wants the new price list by Friday.",
  notes: "- Send prices",
  attendees: [
    { name: "Ana", email: "ana@bakery.com" },
    { name: "Bo", email: "bo@shop.com" },
  ],
  todos: [{ text: "Send the price list", who: "Ana", due: null, quote: "I'll send it" }],
  follow_up: { subject: "Thanks for today", body: "Hi Bo, here are the next steps." },
};

let calls: string[];
let claudeAsks: { system: string; user: string }[];
const ended = () => new Date(Date.now() - HOURS_AGO * MS_PER_HOUR).toISOString();

globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
  const json = (body: unknown, status = OK) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  calls.push(`${url.hostname}${url.pathname}`);
  if (url.hostname === "api.anthropic.com") {
    const body = JSON.parse(String(init?.body));
    claudeAsks.push({ system: body.system, user: body.messages[0].content });
    return json({ id: "msg_1", type: "message", role: "assistant", model: body.model, content: [{ type: "text", text: JSON.stringify(NOTES) }], stop_reason: "end_turn", usage: { input_tokens: TOKENS, output_tokens: TOKENS } });
  }
  if (`${url.protocol}//${url.host}` === BASE && url.pathname === "/api/v3.1/tools/execute/ZOOM_LIST_ALL_RECORDINGS") {
    return json({ successful: true, data: { meetings: [{ uuid: "z1==", topic: "Pricing call", start_time: ended(), recording_files: [{ file_type: "TRANSCRIPT", status: "completed", recording_end: ended() }] }] } });
  }
  if (`${url.protocol}//${url.host}` === BASE && url.pathname === "/api/v3.1/tools/execute/ZOOM_GET_MEETING_TRANSCRIPT") {
    return json({ successful: true, data: { content: { s3url: "https://files.test/z1.vtt" } } });
  }
  if (url.hostname === "files.test") return new Response("WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n<v Ana>I'll send it Friday.\n\n00:00:03.000 --> 00:00:04.000\n<v Bo>Great.");
  throw new Error(`test tried to reach ${url.hostname}${url.pathname}`);
}) as typeof fetch;

const upload = await import("../../src/app/api/meetings/upload/route.ts");
const audio = await import("../../src/app/api/meetings/audio/route.ts");
const { meetingJobHandlers, downloadTranscript } = await import("../../src/lib/meetingServer.ts");

const WS = "11111111-2222-4333-8444-555555555555";
let db: ReturnType<typeof fakeDb>;
let counted: Record<string, unknown>[];

beforeEach(() => {
  calls = [];
  claudeAsks = [];
  counted = [];
  db = fakeDb({ meeting_checks: ["workspace_id", "source", "external_id"] }, { autoId: ["approvals", "activity", "ai_usage"] });
  db.tables.workspaces = [{ id: WS, name: "Ana's Bakery", website: "https://www.bakery.com", plan: "base", status: "active", trial_ends_at: null }];
  db.tables.workspace_members = [{ workspace_id: WS, user_id: "editor1", email: "ana@bakery.com", role: "editor" }];
  db.tables.app_connections = [
    { id: "c1", workspace_id: WS, toolkit: "gmail", composio_account: "ca_g", status: "active", created_at: "2026-12-01T00:00:00Z" },
    { id: "c2", workspace_id: WS, toolkit: "zoom", composio_account: "ca_z", status: "active", created_at: "2026-12-01T00:00:00Z" },
  ];
  db.tables.leads = [{ id: "lead-1", workspace_id: WS, email: "bo@shop.com" }];
  db.tables.meetings = [];
  db.tables.meeting_checks = [];
  db.rpcs.meeting_notes_take = (args) => {
    counted.push(args);
    return true;
  };
  auth.db = db;
  auth.roles = new Map([
    [`editor1:${WS}`, "editor"],
    [`viewer1:${WS}`, "viewer"],
  ]);
});

const post = (user: string, body: Record<string, unknown>) =>
  upload.POST(new Request("https://chat.test/api/meetings/upload", { method: "POST", headers: { authorization: `Bearer ${user}`, "content-type": "application/json" }, body: JSON.stringify(body) }));

test("upload: an editor's transcript becomes notes on the Meetings page, linked to the lead, with Telos's follow-up waiting for approval", async () => {
  const res = await post("editor1", { workspaceId: WS, text: "Ana: I'll send it Friday.\nBo: Great.", title: "Pricing" });
  assert.equal(res.status, OK);
  const body = await res.json();
  assert.equal(body.title, "Pricing");
  const [m] = db.tables.meetings;
  assert.equal(m.workspace_id, WS);
  assert.equal(m.source, "upload");
  assert.equal(m.lead_id, "lead-1");
  assert.equal(m.created_by, "editor1");
  assert.deepEqual(m.follow_up, { to: ["bo@shop.com"], subject: "Thanks for today", body: "Hi Bo, here are the next steps." });
  const [ap] = db.tables.approvals;
  assert.equal(ap.agent, "chief");
  assert.equal(ap.product, "gmail");
  assert.equal(ap.tool, "GMAIL_SEND_EMAIL");
  assert.deepEqual(ap.input, { recipient_email: "bo@shop.com", subject: "Thanks for today", body: "Hi Bo, here are the next steps.", is_html: false });
  assert.equal(m.follow_up_approval, ap.id);
  assert.deepEqual(db.tables.activity.map((a) => a.agent), ["chief", "chief"]);
  assert.equal(db.tables.ai_usage.length, 1);
  assert.equal(counted.length, 1);
  assert.equal(counted[0].p_max, BASE_CAP);
  assert.ok(claudeAsks[0].user.includes("Ana: I'll send it Friday."));
});

test("upload: a viewer can't add notes, and nothing is written", async () => {
  const res = await post("viewer1", { workspaceId: WS, text: "Ana: Hi\nBo: Hello" });
  assert.equal(res.status, FORBIDDEN);
  assert.deepEqual(db.writes, []);
  assert.deepEqual(calls, []);
});

test("audio: without DEEPGRAM_API_KEY it says recordings aren't set up yet", async () => {
  const res = await audio.POST(new Request(`https://chat.test/api/meetings/audio?workspaceId=${WS}`, { method: "POST", headers: { authorization: "Bearer editor1", "content-type": "audio/mpeg" }, body: "x" }));
  assert.equal(res.status, NOT_READY);
  assert.deepEqual(await res.json(), { error: "Recording uploads aren't set up yet. Upload the transcript file instead." });
  assert.deepEqual(calls, []);
});

test("meeting_sync: a finished Zoom transcript becomes notes once; the next run finds it already done", async () => {
  const handlers = meetingJobHandlers(db as never, { log: () => {} });
  const job = { id: 1, kind: "meeting_sync", workspace_id: WS, payload: {}, attempts: 1, max_attempts: 1 };
  assert.deepEqual(await handlers.meeting_sync(job), { status: "done" });
  assert.equal(db.tables.meetings.length, 1);
  assert.equal(db.tables.meetings[0].source, "zoom");
  assert.equal(db.tables.meetings[0].external_id, "z1==");
  assert.ok(claudeAsks[0].user.includes("Ana: I'll send it Friday."));
  assert.ok(calls.includes("files.test/z1.vtt"));
  assert.deepEqual(await handlers.meeting_sync(job), { status: "done" });
  assert.equal(db.tables.meetings.length, 1);
  assert.equal(claudeAsks.length, 1);
});

test("downloadTranscript: https only, and a failed download says so", async () => {
  await assert.rejects(downloadTranscript("http://files.test/x.vtt"), (e: Error) => e.message.includes("isn't https"));
  const missing = (async () => new Response("no", { status: NOT_FOUND })) as unknown as typeof fetch;
  await assert.rejects(downloadTranscript("https://files.test/x.vtt", missing), (e: Error) => e.message.includes(String(NOT_FOUND)));
});

test("audio: a recording skips the proxy, which keeps only 10 MB of a body, and its answer has the same headers", async () => {
  // Next's server code expects this to be set already.
  Object.assign(globalThis, { AsyncLocalStorage });
  const { unstable_doesMiddlewareMatch: runsFor } = await import("next/experimental/testing/server.js");
  const { config } = await import("../../src/proxy.ts");
  const { APP_HEADERS } = await import("../../src/lib/securityHeaders.ts");
  const proxied = (path: string) => runsFor({ config, nextConfig: {}, url: path });
  assert.equal(proxied("/api/meetings/audio?workspaceId=x"), false);
  for (const path of ["/", "/meetings", "/api/meetings/upload", "/api/meetings/audio/other", "/api/approvals/1", "/_next/static/x.js"]) assert.equal(proxied(path), true, path);
  const res = await audio.POST(new Request(`https://chat.test/api/meetings/audio?workspaceId=${WS}`, { method: "POST", headers: { "content-type": "audio/mpeg" }, body: "x" }));
  for (const [k, v] of Object.entries(APP_HEADERS)) assert.equal(res.headers.get(k), v, k);
});
