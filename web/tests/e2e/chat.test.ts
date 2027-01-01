// The chat and app screens in a real browser, with a made-up company. Every request the browser makes is answered
// here, so it needs no keys and no data. It runs only when E2E_APP_URL is set:
//
//   cd web && SUPABASE_URL=https://demo.invalid SUPABASE_PUBLISHABLE_KEY=sb_publishable_demo npx next dev -p 3100
//   E2E_APP_URL=http://localhost:3100 npm run e2e
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { chromium, type Browser, type Page, type Request } from "playwright";

const BASE = (process.env.E2E_APP_URL ?? "").trim().replace(/\/+$/, "");
const WS = "11111111-1111-4111-8111-111111111111";
const USER = "22222222-2222-4222-8222-222222222222";
const T = "44444444-4444-4444-8444-444444444444";
const R = "55555555-5555-4555-8555-555555555555";
const NOW = new Date().toISOString();
const WAIT = 12_000;
const skip = BASE ? false : "set E2E_APP_URL to run it";

type Row = Record<string, unknown>;
type Answer = Row[] | { status: number };
type Db = Record<string, Row[] | ((req: Request, url: URL) => Answer)>;
type Api = Record<string, (req: Request) => Row>;
type FakeChat = { body: Row; send: (e: unknown) => void; close: () => void; drop: () => void };
type Win = Window & { chats: FakeChat[]; offline?: boolean };

const member = { role: "owner", created_at: NOW, workspace: { id: WS, name: "Harper Flooring", website: null, timezone: "America/New_York", plan: "internal", status: "active", trial_ends_at: null, created_at: "2026-01-01T00:00:00Z" } };
const said = (id: number, role: "user" | "agent", content: string, meta: Row = {}): Row => ({ id, role, agent: role === "agent" ? "chief" : null, content, meta, created_at: NOW });
const OLD = [said(1, "user", "FIRST QUESTION"), said(2, "agent", "First answer")];

/** A chat's rows the way PostgREST gives them: filtered by id, sorted, at most 1,000 at a time. */
const rowsOf = (all: () => Row[]) => (_: Request, url: URL) => {
  const q = url.searchParams;
  const under = q.get("id")?.match(/^lt\.(\d+)$/);
  let rows = all().filter((r) => !under || Number(r.id) < Number(under[1]));
  if (q.get("order")?.includes("desc")) rows = [...rows].reverse();
  return rows.slice(0, Math.min(1000, Number(q.get("limit") ?? 1000)));
};
const chat = (messages: () => Row[] = () => OLD): Db => ({ threads: [{ id: T, title: "Old chat", title_smart_at: NOW, updated_at: NOW, created_at: NOW, created_by: USER }], messages: rowsOf(messages) });

let browser: Browser;
before(async () => {
  if (BASE) browser = await chromium.launch();
});
after(() => browser?.close());

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");

/** Opens the app signed in. POST /api/chat is a stream the test writes to through window.chats. */
async function open(path: string, db: Db = {}, api: Api = {}): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(WAIT);
  const person = { id: USER, aud: "authenticated", email: "sam@harperflooring.example", user_metadata: { name: "Sam Harper" }, app_metadata: {}, created_at: "2026-01-01T00:00:00Z" };
  const exp = Math.floor(Date.now() / 1000) + 360_000;
  const session = { access_token: `${b64({ alg: "HS256" })}.${b64({ sub: USER, exp, role: "authenticated" })}.demo`, refresh_token: "demo", token_type: "bearer", expires_in: 360_000, expires_at: exp, user: person };
  await context.route("**/*", (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.host === "demo.invalid") {
      const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*", "access-control-expose-headers": "content-range" };
      if (req.method() === "OPTIONS") return route.fulfill({ status: 200, headers });
      if (!url.pathname.startsWith("/rest/v1/")) return route.fulfill({ status: 200, headers, json: null });
      const table = url.pathname.split("/").pop()!;
      const from = db[table] ?? (table === "workspace_members" ? [member] : []);
      const rows = typeof from === "function" ? from(req, url) : from;
      if (!Array.isArray(rows)) return route.fulfill({ status: rows.status, headers, json: { message: "upstream connect error" } });
      const one = (req.headers().accept ?? "").includes("vnd.pgrst.object");
      return route.fulfill({ status: 200, headers: { ...headers, "content-range": `0-0/${rows.length}` }, json: one ? (rows[0] ?? null) : rows });
    }
    if (url.origin !== BASE) return route.abort();
    if (!url.pathname.startsWith("/api/")) return route.continue();
    const key = Object.keys(api).find((k) => url.pathname.startsWith(k));
    return route.fulfill({ status: 200, json: key ? api[key](req) : {} });
  });
  await page.addInitScript(
    ([s, ws]) => {
      localStorage.setItem("sb-demo-auth-token", s);
      localStorage.setItem("mt.workspace", ws);
      const w = window as unknown as Win;
      const real = window.fetch.bind(window);
      w.chats = [];
      window.fetch = (input, init) => {
        if (!String(input).endsWith("/api/chat")) return real(input, init);
        if (w.offline) return Promise.reject(new TypeError("Failed to fetch"));
        const c = { body: JSON.parse(String(init?.body)) } as FakeChat;
        w.chats.push(c);
        const stream = new ReadableStream<Uint8Array>({
          start(k) {
            c.send = (e) => k.enqueue(new TextEncoder().encode(`${JSON.stringify(e)}\n`));
            c.close = () => k.close();
            c.drop = () => k.error(new TypeError("network error"));
          },
        });
        return Promise.resolve(new Response(stream, { status: 200 }));
      };
    },
    [JSON.stringify(session), WS],
  );
  await page.goto(BASE + path, { waitUntil: "domcontentloaded" });
  return page;
}

const box = (p: Page) => p.locator("#composer");
const sees = (p: Page, text: string) => p.locator(".view").getByText(text).first().waitFor();
const say = async (p: Page, text: string) => {
  await box(p).waitFor();
  await p.waitForTimeout(500);
  await box(p).fill(text);
  await box(p).press("Enter");
};
const chats = (p: Page) => p.evaluate(() => (window as unknown as Win).chats.map((c) => c.body));
const started = (p: Page, n: number) => p.waitForFunction((n) => (window as unknown as Win).chats.length >= n, n);
const emit = (p: Page, ...events: unknown[]) => p.evaluate((es) => es.forEach((e) => (window as unknown as Win).chats.at(-1)!.send(e)), events);
const end = (p: Page, how: "close" | "drop") => p.evaluate((h) => (window as unknown as Win).chats.at(-1)![h](), how);
const finish = async (p: Page, text: string) => {
  await emit(p, { type: "message", agent: "chief", text }, { type: "done" });
  await end(p, "close");
};
const leave = async (p: Page) => {
  await p.locator("a[href='/automations']").first().click();
  await p.waitForURL("**/automations");
};

for (const how of ["close", "drop"] as const)
  test(`a reply cut off by a ${how} keeps its text and offers Retry`, { skip }, async () => {
    const rows = [...OLD];
    const p = await open(`/chat/${T}`, chat(() => rows));
    await sees(p, "First answer");
    await say(p, "SECOND QUESTION");
    await started(p, 1);
    rows.push(said(3, "user", "SECOND QUESTION"));
    await emit(p, { type: "thread", id: T }, { type: "delta", agent: "chief", text: "Half of the answer", start: true });
    await sees(p, "Half of the answer");
    await end(p, how);
    await sees(p, "The connection dropped");
    await sees(p, "Half of the answer");
    await p.getByRole("button", { name: "Retry", exact: true }).last().click();
    await started(p, 2);
    assert.equal((await chats(p))[1].again, true);
    // Cut off again: the whole answer, saved since, is still found.
    await emit(p, { type: "thread", id: T }, { type: "delta", agent: "chief", text: "Half again", start: true });
    await end(p, how);
    await sees(p, "The connection dropped");
    rows.push(said(4, "agent", "FULL ANSWER"));
    await sees(p, "FULL ANSWER");
    assert.equal(await p.getByText("Half").count(), 0);
    await p.close();
  });

test("a reply that finished after the connection dropped replaces the cut one", { skip }, async () => {
  const rows = [...OLD];
  const p = await open(`/chat/${T}`, chat(() => rows));
  await sees(p, "First answer");
  await say(p, "SECOND QUESTION");
  await started(p, 1);
  rows.push(said(3, "user", "SECOND QUESTION"));
  await emit(p, { type: "thread", id: T }, { type: "delta", agent: "chief", text: "Half of", start: true });
  await end(p, "drop");
  await sees(p, "The connection dropped");
  rows.push(said(4, "agent", "FULL ANSWER"));
  await sees(p, "FULL ANSWER");
  assert.equal(await p.getByText("The connection dropped").count(), 0);
  await p.close();
});

test("a failed send puts the words and files back in the box", { skip }, async () => {
  const file = { path: `${WS}/a/notes.txt`, name: "notes.txt", kind: "text", type: "text/plain", size: 5 };
  const p = await open(`/chat/${T}`, chat(), { "/api/chat/files": () => ({ file }) });
  await sees(p, "First answer");
  await p.locator("input[type=file][multiple]").setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hello") });
  await p.locator(".c-files").getByText("5 B").or(p.locator(".c-files li:not(.up)")).first().waitFor();
  await p.evaluate(() => void ((window as unknown as Win).offline = true));
  await say(p, "UNSENT QUESTION");
  await sees(p, "Couldn't reach the server");
  assert.equal(await box(p).inputValue(), "UNSENT QUESTION");
  assert.equal(await p.locator(".bubble").count(), 1);
  assert.equal(await p.locator(".c-files li").count(), 1);
  await p.evaluate(() => void ((window as unknown as Win).offline = false));
  await box(p).press("Enter");
  await started(p, 1);
  const [body] = await chats(p);
  assert.equal(body.text, "UNSENT QUESTION");
  assert.deepEqual(body.files, [file.path]);
  await p.close();
});

test("a first message that fails goes back in the box too", { skip }, async () => {
  const p = await open("/");
  await p.evaluate(() => void ((window as unknown as Win).offline = true));
  await say(p, "NEW QUESTION");
  await sees(p, "Couldn't reach the server");
  assert.equal(await box(p).inputValue(), "NEW QUESTION");
  await p.close();
});

test("Run now in a new chat runs once, in its own chat", { skip }, async () => {
  const routine = { id: R, workspace_id: WS, title: "Friday report", instruction: "WRITE THE REPORT", days: [5], at_time: "16:00", enabled: true, last_run_at: null, last_note: null, last_thread_id: null, created_at: NOW };
  const p = await open("/", { routines: [routine] });
  await say(p, "Every Friday write a report");
  await started(p, 1);
  await emit(p, { type: "thread", id: T }, { type: "card", agent: "chief", card: { id: "c1", kind: "automation", title: "Friday report", note: null, agent: "chief", ref: "schedule", item: R } });
  await finish(p, "Built it.");
  await p.getByRole("button", { name: "Run it now" }).click();
  await started(p, 2);
  assert.equal((await chats(p))[1].routineId, R);
  await leave(p);
  await p.goBack();
  await p.waitForTimeout(1500);
  assert.equal((await chats(p)).length, 2);
  await p.close();
});

test("coming back mid-reply shows Telos working, then the answer", { skip }, async () => {
  const rows = [...OLD];
  const p = await open(`/chat/${T}`, chat(() => rows));
  await sees(p, "First answer");
  await say(p, "SECOND QUESTION");
  await started(p, 1);
  rows.push(said(3, "user", "SECOND QUESTION"));
  await emit(p, { type: "thread", id: T });
  await leave(p);
  await p.goBack();
  await sees(p, "Telos is working");
  rows.push(said(4, "agent", "FULL ANSWER"));
  await finish(p, "FULL ANSWER");
  await sees(p, "FULL ANSWER");
  assert.equal(await p.getByText("Telos is working").count(), 0);
  await p.close();
});

test("coming back after Stop doesn't wait for an answer", { skip }, async () => {
  const rows = [...OLD];
  const p = await open(`/chat/${T}`, chat(() => rows));
  await sees(p, "First answer");
  await say(p, "SECOND QUESTION");
  await started(p, 1);
  rows.push(said(3, "user", "SECOND QUESTION"));
  await emit(p, { type: "thread", id: T });
  await p.getByRole("button", { name: "Stop" }).click();
  // The fake stream doesn't know about the abort, so it ends the way a cancelled one does.
  await end(p, "drop");
  await p.waitForTimeout(500);
  await leave(p);
  await p.goBack();
  await sees(p, "SECOND QUESTION");
  await p.waitForTimeout(1000);
  assert.equal(await p.getByText("Telos is working").count(), 0);
  await p.close();
});

test("one failed refresh keeps the page on screen", { skip }, async () => {
  let down = false;
  let failed = false;
  const p = await open("/settings", {
    workspace_members: () => {
      failed ||= down;
      return down ? { status: 503 } : [member];
    },
    workspaces: () => {
      down = true;
      return [{ id: WS }];
    },
  });
  await p.locator(".view input").first().fill("Harper Floors");
  await p.locator(".view button[type=submit]").first().click();
  // The reader tries a few times before it gives up.
  await p.waitForTimeout(9000);
  assert.ok(failed, "the list was read again");
  assert.ok(await p.locator(".view input").first().isVisible());
  await p.close();
});

test("a failed first load can be tried again", { skip }, async () => {
  let down = true;
  const p = await open("/settings", { workspace_members: () => (down ? { status: 503 } : [member]) });
  const again = p.getByRole("button", { name: "Try again" });
  await again.waitFor();
  down = false;
  await again.click();
  await p.locator(".view input").first().waitFor();
  await p.close();
});

test("a new chat that starts late doesn't pull the person back", { skip }, async () => {
  const p = await open("/");
  await say(p, "HELLO THERE");
  await started(p, 1);
  await leave(p);
  await emit(p, { type: "thread", id: T });
  await p.waitForTimeout(1000);
  assert.equal(new URL(p.url()).pathname, "/automations");
  await p.close();
});

test("an approval that fails stays open with what went wrong", { skip }, async () => {
  const mk = (id: number, title: string): Row => ({ id, product: "gmail", tool: "GMAIL_SEND_EMAIL", title, why: "", agent: "chief", thread_id: null, input: { to: "ana@harper.example" }, status: "pending", result: null, created_at: NOW, decided_at: null });
  const rows = [mk(8, "Email Ana"), mk(7, "Email Ben")];
  const p = await open(
    "/approvals",
    { approvals: (_, url) => rows.filter((r) => url.searchParams.get("id") === `eq.${r.id}` || (!url.searchParams.has("id") && (url.searchParams.get("status") === "eq.pending") === (r.status === "pending"))) },
    { "/api/approvals/": () => Object.assign(rows[0], { status: "failed", result: "Gmail refused the login" }) },
  );
  await p.locator(".review h3", { hasText: "Email Ana" }).waitFor();
  await p.locator(".review").getByRole("button", { name: "Approve" }).click();
  await p.locator(".review").getByText("What went wrong").waitFor();
  assert.match(await p.locator(".review").innerText(), /Email Ana[\s\S]*Gmail refused the login/);
  await p.close();
});

test("a card's message waits for the reply being written", { skip }, async () => {
  let connected = false;
  const p = await open(`/chat/${T}`, { ...chat(), app_connections: () => (connected ? [{ status: "active" }] : []) }, { "/api/apps/connect": () => ({ url: "about:blank" }) });
  await sees(p, "First answer");
  await say(p, "Connect my email");
  await started(p, 1);
  await emit(p, { type: "thread", id: T }, { type: "card", agent: "chief", card: { id: "c2", kind: "connect", app: "gmail", text: "Connect Gmail", title: null, note: null, agent: "chief" } });
  await finish(p, "Here you go.");
  await p.locator(".acard").getByRole("button", { name: /Connect/ }).click();
  await say(p, "ANOTHER QUESTION");
  await started(p, 2);
  connected = true;
  await p.waitForTimeout(6000);
  assert.equal((await chats(p)).length, 2);
  await finish(p, "Second answer.");
  await started(p, 3);
  assert.match(String((await chats(p))[2].text), /Gmail is connected/);
  await p.close();
});

test("a long chat opens on its newest messages, with the earlier ones a press away", { skip }, async () => {
  const rows = Array.from({ length: 1200 }, (_, i) => said(i + 1, i % 2 ? "agent" : "user", `Line ${i + 1}.`));
  const p = await open(`/chat/${T}`, chat(() => rows));
  await sees(p, "Line 1200.");
  const first = async () => (await p.locator(".msg").first().innerText()).match(/Line (\d+)\./)![1];
  const oldest = Number(await first());
  assert.ok(oldest > 1);
  // The message being read stays where it was while older ones arrive above it.
  await p.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await p.waitForTimeout(300);
  const mark = p.getByText(`Line ${oldest}.`, { exact: true });
  await p.getByRole("button", { name: "Show earlier" }).click();
  await p.getByText(`Line ${oldest - 1}.`, { exact: true }).waitFor();
  await p.waitForTimeout(300);
  const y = (await mark.boundingBox())!.y;
  assert.ok(y >= 0 && y < 900, `the message stayed in view, at ${y}`);
  assert.ok(Number(await first()) < oldest);
  await p.close();
});

test("Enter that confirms typed characters doesn't send", { skip }, async () => {
  const p = await open(`/chat/${T}`, chat());
  await sees(p, "First answer");
  await box(p).fill("にほん");
  // Safari ends the composition before this key press, and marks it with key code 229.
  await box(p).evaluate((el) => el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", keyCode: 229, bubbles: true, cancelable: true } as KeyboardEventInit)));
  await p.waitForTimeout(300);
  assert.equal((await chats(p)).length, 0);
  assert.equal(await box(p).inputValue(), "にほん");
  await p.close();
});
