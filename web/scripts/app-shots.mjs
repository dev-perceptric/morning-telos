// Pictures of the real app for blog posts, with a made-up company in it. No server data and no real accounts: every
// request the browser makes is answered here.
//
//   cd web && SUPABASE_URL=https://demo.invalid SUPABASE_PUBLISHABLE_KEY=sb_publishable_demo npx next dev -p 3100
//   node scripts/app-shots.mjs [name ...]     (writes site/img/blog/shots/<name>.webp)
//
// To add a picture, add a screen to SCREENS. Cards follow src/lib/cards.ts.
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import sharp from "sharp";

const BASE = process.env.APP_URL ?? "http://localhost:3100";
const OUT = fileURLToPath(new URL("../../site/img/blog/shots/", import.meta.url));
/** Twice the width a picture has on the page, so it stays sharp. */
const WIDTH = 1600;
/** Every picture is 8 wide by 5 tall, like the other screenshots on the blog. */
const SHAPE = 1.6;
const HEIGHT = 850;
const WS = "11111111-1111-4111-8111-111111111111";
const USER = "22222222-2222-4222-8222-222222222222";
const BOX = "33333333-3333-4333-8333-333333333333";
const FLOW = "flow_harper_quote";
const THREAD = (n) => `44444444-4444-4444-8444-${String(n).padStart(12, "0")}`;
const NOW = Date.parse("2027-01-12T15:05:00Z");
const ago = (min) => new Date(NOW - min * 60_000).toISOString();
const card = (n, c) => ({ id: `c_harper${String(n).padStart(6, "0")}`, agent: "chief", title: null, note: null, ...c });

const EMAILS = {
  1: { to: "dana@reyes-home.example", subject: "Your tile question, and a time on Thursday", body: "Hi Dana,\n\nYes, we install over tile when it's level and firmly stuck down. We check both on the first visit.\n\nI have Thursday at 10:30 open for a quick look. Would that suit you?\n\nSam" },
  2: { to: "maria@ortiz.example", subject: "Your kitchen floor, and March", body: "Hi Maria,\n\nYou asked if we could finish before your family visits in March. We can, if we start by February 9. Would a call on Thursday help you decide?\n\nSam" },
  3: { to: "owen@hartley.example", subject: "See you tomorrow at 9:00", body: "Hi Owen,\n\nWe're booked to measure your hallway tomorrow at 9:00. Reply here if you'd like another time.\n\nSam" },
};
const approvals = Object.entries(EMAILS).map(([id, input]) => ({ id: Number(id), workspace_id: WS, thread_id: null, agent: "chief", product: "gmail", tool: "GMAIL_SEND_EMAIL", input: { recipient_email: input.to, subject: input.subject, body: input.body }, title: `Email ${input.to}`, why: "", status: "pending", result: null, decided_by: null, created_at: ago(4), decided_at: null, finished_at: null }));
const email = (n, id, title) => card(n, { kind: "email_preview", approval_id: id, title, ...EMAILS[id] });

const CHATS = {
  1: { title: "Plan for today", ask: "What does today look like?", say: "Good morning, Sam. You have three visits today, and two emails that are worth answering before the first one.", cards: [card(1, { kind: "summary", title: "Tuesday, January 12", rows: [
    { label: "Visits", value: "3", detail: "First one is the Hartley hallway at 9:00", action: null, link: "calendar", icon: "meetings" },
    { label: "Emails", value: "2", detail: "Waiting for you: Dana Reyes and Park Dental", action: null, link: "inbox", icon: "email" },
    { label: "Open quotes", value: "3", detail: "$14,350 with no answer yet", action: null, link: "leads", icon: "leads" },
    { label: "Late invoice", value: "$1,450", detail: "Invoice 1042 is 4 days late", action: null, link: null, icon: "money" },
  ] }), card(2, { kind: "quick_replies", replies: ["Draft both replies", "Follow up on the quotes", "Remind them about invoice 1042"] })] },
  2: { title: "Open quotes", ask: "Which quotes are still open?", say: "Three quotes have had no answer for four days or more. I'd start with Maria, because she has a deadline.", cards: [card(3, { kind: "table", columns: ["Customer", "Job", "Quote", "Waiting"], numeric: [false, false, false, false], rows: [["Maria Ortiz", "Kitchen floor", "$8,400", "5 days"], ["Park Dental", "Waiting room", "$4,050", "4 days"], ["Tom Becker", "Stairs", "$1,900", "9 days"]].map((cells) => ({ cells, action: null })), actions: [] }), email(4, 2, "Follow-up for Maria")] },
  3: { title: "Tomorrow's visits", ask: "Who needs a reminder for tomorrow?", say: "You have two visits tomorrow. Priya has already confirmed, so only Owen needs a reminder.", cards: [card(5, { kind: "table", columns: ["Time", "Customer", "Visit", "Status"], numeric: [false, false, false, false], rows: [["9:00 AM", "Owen Hartley", "Measure the hallway", "No reply yet"], ["1:30 PM", "Priya Nair", "Choose samples", "Confirmed"]].map((cells) => ({ cells, action: null })), actions: [] }), email(6, 3, "Reminder for Owen")] },
  4: { title: "Quote form to HubSpot", ask: "When someone fills in our quote form, add them to HubSpot and email me.", say: "It's built, and it's off until you turn it on. Run a test first if you'd like to see it work.", cards: [card(7, { kind: "automation", ref: "flow", item: FLOW, title: "Quote form to HubSpot" })] },
  5: { title: "Missed in #jobs", ask: "What did I miss in #jobs on Slack yesterday?", say: "Four things came up in #jobs yesterday, Sam. Two of them still need an answer from you.", cards: [card(8, { kind: "table", columns: ["From", "What they said", "Where it stands"], numeric: [false, false, false], rows: [["Luis", "Can we start Park Dental on a Saturday?", "Needs you"], ["Priya", "The oak samples are two days late", "Needs you"], ["Luis", "Hartley hallway needs 14 boxes", "Ordered by Priya"], ["Ana", "Invoice 1042 went out again", "Done"]].map((cells) => ({ cells, action: null })), actions: [] }), card(9, { kind: "quick_replies", replies: ["Tell Luis Saturday is fine", "Email the supplier about the samples", "Do this every morning at 8"] })] },
};
const threads = Object.entries(CHATS).map(([n, c]) => ({ id: THREAD(n), workspace_id: WS, title: c.title, updated_at: ago(n * 50), created_at: ago(n * 60), created_by: USER, title_smart_at: ago(n * 50) }));
const messages = Object.entries(CHATS).flatMap(([n, c]) => [
  { id: n * 10, thread_id: THREAD(n), workspace_id: WS, role: "user", agent: null, content: c.ask, meta: {} },
  { id: n * 10 + 1, thread_id: THREAD(n), workspace_id: WS, role: "agent", agent: "chief", content: c.say, meta: { cards: c.cards } },
]);

const mail = [
  ["Dana Reyes", "dana@reyes-home.example", "Do you install over tile?", "Asks if you can lay a floor over tile, and if you're free this week.", "reply", 22, EMAILS[1].body],
  ["Park Dental", "office@parkdental.example", "Waiting room quote", "Wants to know if the work can be done on a weekend.", "reply", 95, "Hi,\n\nYes, we can work Saturday and Sunday so your patients aren't disturbed."],
  ["Tom Becker", "tom@becker.example", "Stairs", "Asks if a runner would cost less than new wood.", "reply", 240, "Hi Tom,\n\nA runner usually costs less. I can send you both prices."],
].map(([person_name, person_email, subject, summary, label, min, draft], i) => ({ id: THREAD(900 + i), mailbox_id: BOX, workspace_id: WS, user_id: USER, external_id: `x${i}`, message_id: `m${i}`, person_name, person_email, subject, summary, label, draft, draft_state: "ready", url: null, last_at: ago(min) }));
const mailboxes = [{ id: BOX, workspace_id: WS, user_id: USER, toolkit: "gmail", address: "sam@harperflooring.example", status: "active", organize: true, drafts: true, voice: "Friendly and short.", synced_at: ago(1), last_error: null }];
const opened = { messages: [{ id: "m0", name: "Dana Reyes", email: "dana@reyes-home.example", to: "sam@harperflooring.example", at: ago(22), mine: false, text: "Hi there,\n\nDo you install over tile, or does the old floor have to come up first? And could someone come and look this week?\n\nThanks,\nDana" }], last: "m0", reply: { name: "Dana Reyes", email: "dana@reyes-home.example" } };

const flow = { id: FLOW, name: "Quote form to HubSpot", on: false, published: false, unpublishedChanges: false, updated: ago(3), trigger: { name: "trigger", app: "google-forms", action: "new_response", label: "Someone fills in the quote form" }, steps: [{ name: "step_1", app: "hubspot", action: "create_contact", label: "Add them to HubSpot as a contact" }, { name: "step_2", app: "gmail", action: "send_email", label: "Email Sam their details and question" }] };
const apps = { on: true, connections: ["gmail", "googlecalendar", "hubspot", "slack"].map((toolkit, i) => ({ id: `a${i}`, toolkit, status: "active", account_label: null, last_error: null })), apps: [] };

const workspace = { id: WS, name: "Harper Flooring", website: "https://harperflooring.example", timezone: "America/New_York", plan: "base", status: "active", trial_ends_at: null, created_at: "2026-06-01T12:00:00Z" };
const TABLES = {
  workspace_members: [{ role: "owner", created_at: workspace.created_at, user_id: USER, workspace_id: WS, workspace }],
  workspaces: [workspace], threads, messages, approvals, mailboxes, mail_threads: mail,
  knowledge_docs: [{ id: THREAD(800), workspace_id: WS, title: "Harper Flooring", source: "website", body: "Floors for homes and small offices.", updated_at: ago(900) }],
};
const API = {
  "/api/automations": (b) => (b.action === "flow" ? { flow, runs: [] } : { flows: [{ ...flow, lastRun: null }], connections: [], logins: [] }),
  "/api/apps/list": () => apps,
  "/api/mailbox/check": () => ({ ok: true }),
  "/api/mailbox/thread": () => ({ thread: opened }),
};

// What to photograph: the page, what to press first, and what has to be on screen.
const SCREENS = {
  "app-morning-brief": { path: `/chat/${THREAD(1)}`, wait: "Hartley hallway" },
  "app-open-quotes": { path: `/chat/${THREAD(2)}`, wait: "Follow-up for Maria", height: 1010 },
  "app-visit-reminders": { path: `/chat/${THREAD(3)}`, wait: "Reminder for Owen", height: 980 },
  "app-automation": { path: `/chat/${THREAD(4)}`, wait: "It's built", press: "Open" },
  "app-slack-recap": { path: `/chat/${THREAD(5)}`, wait: "Hartley hallway needs" },
  "app-inbox": { path: "/inbox", wait: "Do you install over tile?", press: "Dana Reyes" },
};

/** The filters the app adds to an address (id=eq.1, id=in.(1,2)), applied to the made-up rows. */
function rowsFor(table, q) {
  const keep = (r) => [...q].every(([k, v]) => {
    if (!(k in r) || typeof v !== "string") return true;
    if (v.startsWith("eq.")) return String(r[k]) === v.slice(3);
    if (v.startsWith("in.(")) return v.slice(4, -1).split(",").map((x) => x.replaceAll('"', "")).includes(String(r[k]));
    return true;
  });
  return (TABLES[table] ?? []).filter(keep);
}

const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*", "access-control-expose-headers": "content-range" };
async function supabase(route) {
  const req = route.request();
  const url = new URL(req.url());
  if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
  const json = (body, headers = {}) => route.fulfill({ status: 200, headers: { ...CORS, ...headers, "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!url.pathname.startsWith("/rest/v1/") || url.pathname.includes("/rpc/")) return json(null);
  const rows = rowsFor(url.pathname.split("/").pop(), url.searchParams);
  const one = (req.headers().accept ?? "").includes("vnd.pgrst.object");
  return json(one ? (rows[0] ?? null) : rows, { "content-range": `0-${Math.max(0, rows.length - 1)}/${rows.length}` });
}

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const person = { id: USER, aud: "authenticated", role: "authenticated", email: "sam@harperflooring.example", user_metadata: { name: "Sam Harper" }, app_metadata: {}, created_at: "2026-06-01T12:00:00Z" };
const exp = Math.floor(NOW / 1000) + 86_400 * 30;
const session = { access_token: `${b64({ alg: "HS256" })}.${b64({ sub: USER, exp, role: "authenticated" })}.demo`, refresh_token: "demo", token_type: "bearer", expires_in: 86_400 * 30, expires_at: exp, user: person };

const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(SCREENS);
const browser = await chromium.launch();
const context = await browser.newContext({ deviceScaleFactor: 2, timezoneId: "America/New_York", locale: "en-US", reducedMotion: "reduce" });
await context.clock.setFixedTime(NOW);
await context.addInitScript(([s, ws]) => {
  localStorage.setItem("sb-demo-auth-token", s);
  localStorage.setItem("mt.workspace", ws);
}, [JSON.stringify(session), WS]);
await context.route("https://demo.invalid/**", supabase);
await context.route(`${BASE}/api/**`, (route) => {
  const make = API[new URL(route.request().url()).pathname];
  return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(make ? make(route.request().postDataJSON() ?? {}) : {}) });
});
await context.route("**/ingest/**", (route) => route.abort());
for (const name of names) {
  const s = SCREENS[name];
  if (!s) throw new Error(`No screen called ${name}. Pick from ${Object.keys(SCREENS).join(", ")}.`);
  const page = await context.newPage();
  page.on("pageerror", (e) => console.error(name, e.message));
  const height = s.height ?? HEIGHT;
  await page.setViewportSize({ width: Math.round(height * SHAPE), height });
  await page.goto(BASE + s.path);
  await page.getByText(s.wait).first().waitFor({ timeout: 30_000 });
  if (s.press) await page.locator("main").getByText(s.press).last().click();
  // The dev server's own badge isn't part of the app.
  await page.addStyleTag({ content: "nextjs-portal{display:none}" });
  await page.waitForTimeout(1000);
  // A chat opens at its newest message. Go back up, so the question shows too.
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(300);
  await sharp(await page.screenshot()).resize({ width: WIDTH }).webp({ quality: 86 }).toFile(`${OUT}${name}.webp`);
  console.log(name);
  await page.close();
}
await browser.close();
