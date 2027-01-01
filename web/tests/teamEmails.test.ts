// The emails from Telos (src/lib/teamEmails.ts), when each is due (src/lib/lifecycle.ts), the ask= links
// (src/lib/emailLinks.ts) and which areas have done work (src/lib/lifecycleDb.ts). All pure: nothing is sent.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";
import { askFromLink, ASK_MAX, ASK_WAIT_MS, askToKeep, keptAsk, withoutAsk } from "../src/lib/emailLinks.ts";
import { esc, renderEmail, type Email } from "../src/lib/emailKit.ts";
import { aiAllowanceEmail, trialDay12Email, trialDay7Email, trialEndedEmail, trialLastDayEmail, weeklyDigestEmail } from "../src/lib/emails.ts";
import { dueEmails, isOptional, needsUsage, nextTrialTip, TIP_DAYS, weeklyTopic, type LifecycleWorkspace } from "../src/lib/lifecycle.ts";
import { areasDone } from "../src/lib/lifecycleDb.ts";
import { usedName } from "../src/lib/progress.ts";
import {
  appLink,
  approvalsWaitingEmail,
  firstChatEmail,
  paymentFailedEmail,
  tipEmail,
  TOPICS,
  TRIAL_TOPICS,
  welcomeEmail,
  winbackEmail,
  WINBACK_DAYS,
  type Usage,
} from "../src/lib/teamEmails.ts";

const owner = { email: "ana@example.com", workspace: "Ana's <Bakery>", appUrl: "https://chat.example.test", timezone: "America/Chicago" };
// The longest line there is: a long day name and both products.
const removal = { at: "2026-12-30T18:00:00.000Z", products: ["arrowsterr" as const, "capybaroar" as const] };
const unsub = "https://chat.example.test/api/email/unsubscribe?t=abc";
const T = (iso: string) => Date.parse(iso);

const fresh = (o: Partial<Usage> = {}): Usage => ({ chats: 0, agents: [], apps: 0, knowledge: 0, routines: 0, approvalsDone: 0, waiting: null, texting: false, social: false, sent: [], ...o });

// ─────────────── the emails ───────────────

const all: [string, Email][] = [
  ["welcome", welcomeEmail(owner)],
  ["first chat", firstChatEmail(owner, unsub)],
  ["approvals", approvalsWaitingEmail(owner, { count: 3 }, unsub)],
  ["payment", paymentFailedEmail(owner)],
  ...TOPICS.map((t): [string, Email] => [`tip ${t.id}`, tipEmail(owner, t, `tip_${t.id}`, unsub)]),
  ...WINBACK_DAYS.map((d): [string, Email] => [`winback ${d}`, winbackEmail(owner, d, unsub)]),
  ...WINBACK_DAYS.map((d): [string, Email] => [`winback ${d} with a date`, winbackEmail(owner, d, unsub, removal)]),
];

// The warm voice rules in CLAUDE.md, as far as a test can check them.
const BANNED = /[—–]|\b(simply|quietly|obviously|delve|unlock|leverage|seamless|robust|supercharge|game-changer|furthermore|moreover)\b|great question|let's dive in|!!/i;

test("every team email has the look, the owner's footer, escaped names and none of the words our voice avoids", () => {
  for (const [name, m] of all) {
    assert.match(m.html, /background:#faf9f5/, name);
    assert.ok(m.text.startsWith("Morning Telos\n"), name);
    assert.match(m.text, /\n--\nSent to ana@example\.com because you own Ana's <Bakery> on Morning Telos\./, name);
    assert.ok(m.html.includes("Ana&#39;s &lt;Bakery&gt;"), name);
    assert.doesNotMatch(m.html, /<Bakery>/, name);
    assert.doesNotMatch(m.subject + m.preview + m.text, BANNED, name);
    assert.ok(m.subject.length <= 70, `${name}: subject is long`);
  }
});

// Short paragraphs read like a note from a friend. 130 characters is about two lines in the email's 520px column.
const PARAGRAPH_MAX = 130;
const ends = new Date("2026-11-30T21:30:00Z");
const week = { from: new Date("2026-11-16T06:00:00Z"), to: new Date("2026-11-23T06:00:00Z") };
const lifecycle: [string, Email][] = [
  ["day7", trialDay7Email(owner, { chats: 3, approvals: 1, routines: 0 })],
  ["day7 quiet", trialDay7Email(owner, { chats: 0, approvals: 0, routines: 0 })],
  ["day12", trialDay12Email(owner, ends)],
  ["last", trialLastDayEmail(owner, ends, ends)],
  ["ended", trialEndedEmail(owner)],
  ["ended with a date", trialEndedEmail(owner, removal)],
  ["ai trial", aiAllowanceEmail(owner, { percent: 81, trial: true, top: false })],
  ["ai paid", aiAllowanceEmail(owner, { percent: 81, trial: false, top: false })],
  ["digest", weeklyDigestEmail(owner, { chats: 0, approvals: 0, routines: 0 }, week, unsub)],
];

test("every paragraph is one or two lines, and no email runs long", () => {
  for (const [name, m] of [...all, ...lifecycle]) {
    const body = m.text.split("\n--\n")[0].split("\n\n").slice(2);
    const paragraphs = body.filter((p) => !p.startsWith("- ") && !p.startsWith("From ") && !/https?:\/\//.test(p));
    for (const p of paragraphs) assert.ok(p.length <= PARAGRAPH_MAX, `${name}: "${p}" is ${p.length} characters`);
    assert.ok(paragraphs.length <= 9, `${name} has ${paragraphs.length} paragraphs`);
  }
});

test("each email shows Telos's picture from the app's own address, and every picture exists", () => {
  for (const [name, m] of all) {
    const imgs = [...m.html.matchAll(/<img src="([^"]+)"[^>]*alt="([^"]+)"/g)];
    assert.ok(imgs.length >= 1, name);
    for (const [, src, alt] of imgs) {
      const k = /^https:\/\/chat\.example\.test\/img\/email\/telos(-paused)?\.png$/.exec(src);
      assert.ok(k, `${name}: ${src}`);
      assert.equal(alt, "Telos", name);
      assert.ok(existsSync(new URL(`../public/img/email/telos${k[1] ?? ""}.png`, import.meta.url)), src);
    }
  }
});

test("tips, nudges and win-backs carry the unsubscribe link. The welcome and billing emails always go", () => {
  for (const [name, m] of all) {
    const optional = !["welcome", "payment"].includes(name);
    assert.equal(m.text.includes(`Unsubscribe: ${unsub}`), optional, name);
  }
});

test("a tip comes from Telos, signs off, and its button types the ask into the app with utm tags", () => {
  const inbox = TOPICS.find((t) => t.id === "support")!;
  const m = tipEmail(owner, inbox, "tip_support", unsub);
  assert.match(m.text, /^From Telos, Your assistant$/m);
  assert.match(m.text, /Talk soon, Telos/);
  const url = new URL(/Ask Telos to check my inbox: (\S+)/.exec(m.text)![1]);
  assert.equal(url.origin + url.pathname, "https://chat.example.test/");
  assert.equal(url.searchParams.get("utm_campaign"), "tip_support");
  assert.equal(url.searchParams.get("utm_source"), "email");
  assert.equal(askFromLink(url.search), inbox.button.ask);
  assert.ok(m.html.includes(`href="${esc(url.toString())}"`));
});

test("no email names an old teammate or tags one, and every topic has its own id", () => {
  assert.equal(new Set(TOPICS.map((t) => t.id)).size, TOPICS.length);
  for (const t of TOPICS) {
    if (t.button.ask) assert.doesNotMatch(t.button.ask, /@/, t.id);
    assert.ok(t.button.path.startsWith("/"), t.id);
  }
  for (const [name, m] of [...all, ...lifecycle]) assert.doesNotMatch(m.subject + m.preview + m.text, /\b(Alexander|Midas|Irene|Cleo|Cyrus|Leo|Theseus|Archon|teammates?|AI team)\b/, name);
  assert.equal(TRIAL_TOPICS.length, TIP_DAYS.length, "one tip for each tip day of the trial");
});

test("the welcome email introduces Telos, what it does, automations and approvals", () => {
  const m = welcomeEmail(owner);
  assert.equal(m.subject, "Meet Telos at Ana's <Bakery>");
  for (const job of ["Answer your email", "Follow up with leads", "Book meetings", "Write your posts"]) assert.match(m.text, new RegExp(`- ${job}`));
  assert.match(m.text, /turn it into an automation/);
  assert.match(m.text, /Nothing goes out until you say yes/);
  assert.match(welcomeEmail(owner, "Ana").text, /Hi Ana, I'm Telos\./);
});

test("the paused win-backs show a gray face, and the 30-day one says it's the last", () => {
  assert.match(winbackEmail(owner, 4, unsub).html, /img\/email\/telos-paused\.png/);
  assert.doesNotMatch(winbackEmail(owner, 30, unsub).html, /-paused\.png/);
  assert.match(winbackEmail(owner, 30, unsub).text, /last email I'll send about your trial/);
});

test("the approvals nudge says one thing is ready, or how many things wait", () => {
  assert.equal(approvalsWaitingEmail(owner, { count: 1 }, unsub).subject, "I have something ready for your approval");
  assert.equal(approvalsWaitingEmail(owner, { count: 3 }, unsub).subject, "3 things are waiting for your approval");
});

test("day 7 lists jobs to try next and offers an automation; a busy digest has no nudge", () => {
  const d7 = trialDay7Email(owner, { chats: 2, approvals: 0, routines: 0 });
  assert.match(d7.text, /- 2 chats\n- 0 approvals done\n- 0 routines run/);
  for (const job of ["answer your inbox", "find new leads", "book meetings", "plan and write your posts"]) assert.match(d7.text, new RegExp(`- I can ${job}`));
  assert.match(d7.text, /turn it into an automation/);
  const week1 = { chats: 4, approvals: 2, routines: 0 };
  assert.doesNotMatch(weeklyDigestEmail(owner, week1, week, unsub).text, /A quiet one/);
  assert.match(weeklyDigestEmail(owner, { chats: 0, approvals: 0, routines: 0 }, week, unsub).text, /A quiet one/);
});

test("areasDone: work saved under one key still counts for its area, by what was made", () => {
  const none = { agents: ["chief"], approvals: [], used: [], leads: 0, campaigns: 0, meetings: 0, mailboxes: 0 };
  assert.deepEqual(areasDone(none), ["chief"], "a chat alone is no area's work");
  const made = (o: Partial<Parameters<typeof areasDone>[0]>) => areasDone({ ...none, ...o }).filter((k) => k !== "chief");
  assert.deepEqual(made({ leads: 1 }), ["sales"]);
  assert.deepEqual(made({ campaigns: 1 }), ["email"]);
  assert.deepEqual(made({ meetings: 1 }), ["forms"]);
  assert.deepEqual(made({ mailboxes: 1 }), ["support"]);
  // Approvals, by the product and tool they run.
  const by = (product: string, tool = "X") => made({ approvals: [{ product, tool }] });
  assert.deepEqual([by("capybaroar"), by("arrowsterr"), by("hubspot"), by("googlecalendar"), by("zendesk")], [["social"], ["seo"], ["sales"], ["forms"], ["support"]]);
  assert.deepEqual(by("gmail", "GMAIL_REPLY_TO_THREAD"), ["support"]);
  assert.deepEqual(by("gmail", "GMAIL_SEND_EMAIL"), [], "a new email isn't inbox work");
  assert.deepEqual(by("notion"), []);
  // Search work only reads, so it shows in the names of the tools a reply used.
  const label = (name: string, l: string) => usedName({ name, label: l });
  assert.deepEqual(made({ used: [label("arrowsterr__get_ai_visibility", "SEO and AI visibility: get ai visibility")] }), ["seo"]);
  assert.deepEqual(made({ used: [label("arrowsterr__domain_overview", "SEO and AI visibility: domain overview")] }), ["seo"]);
  assert.deepEqual(made({ used: [label("capybaroar__get_analytics", "Social media: get analytics"), label("search_knowledge", "Searching Knowledge")] }), []);
  // Older work keeps its own key, and unknown names are dropped.
  assert.deepEqual(areasDone({ ...none, agents: ["social", "social", "nope", null] }), ["social"]);
});

test("every tip about an area stops once that area has done work the new way", () => {
  const none = { agents: ["chief"], approvals: [], used: [], leads: 0, campaigns: 0, meetings: 0, mailboxes: 0 };
  const work: Record<string, Partial<Parameters<typeof areasDone>[0]>> = {
    support: { mailboxes: 1 },
    social: { approvals: [{ product: "capybaroar", tool: "create_posts" }] },
    forms: { meetings: 1 },
    sales: { leads: 1 },
    email: { campaigns: 1 },
    seo: { used: ["ai visibility"] },
  };
  for (const [id, w] of Object.entries(work)) {
    const topic = TOPICS.find((t) => t.id === id)!;
    assert.equal(topic.done!(fresh({ agents: areasDone(none) })), false, id);
    assert.equal(topic.done!(fresh({ agents: areasDone({ ...none, ...w }) })), true, id);
  }
});

test("pictures only show from https addresses", () => {
  const m = renderEmail({ subject: "s", preview: "p", title: "t", blocks: [{ t: "from", name: "X", role: "r", img: "javascript:alert(1)" }, { t: "person", name: "Y", img: "http://x.test/a.png", text: "z" }], footer: { text: "f" } });
  assert.doesNotMatch(m.html, /<img/);
});

// ─────────────── links ───────────────

test("a message waits for someone to finish signing up, for a day", () => {
  const now = 1_800_000_000_000, raw = askToKeep("?ask=%40Midas%20find%20late%20invoices&from=chase-overdue-invoices", now);
  assert.deepEqual(keptAsk(raw, now + 60_000), { text: "@Midas find late invoices", from: "chase-overdue-invoices" });
  assert.deepEqual(keptAsk(raw, now), keptAsk(raw, now + ASK_WAIT_MS));
  assert.equal(keptAsk(raw, now + ASK_WAIT_MS + 1), null);
  assert.equal(keptAsk(raw, now - 1), null);
  assert.equal(keptAsk(askToKeep("?ask=hi&from=../x", now), now)?.from, null);
  for (const nothing of ["", "?from=x", "?ask=%20"]) assert.equal(askToKeep(nothing, now), null);
  for (const broken of [null, "", "{", "null", "3", '{"text":5,"at":1}', '{"text":"hi"}']) assert.equal(keptAsk(broken, now), null);
  assert.equal(keptAsk(JSON.stringify({ text: "x".repeat(900), at: now }), now)!.text.length, ASK_MAX);
});

test("ask= is read, cleaned and capped, and taken out of the address without touching the rest", () => {
  assert.equal(askFromLink("?ask=%40Leo%20plan%20my%20week&utm_source=email"), "@Leo plan my week");
  assert.equal(askFromLink("?ask=a%0A%0Db%00c"), "a b c");
  assert.equal(askFromLink("?ask=%20%20"), null);
  assert.equal(askFromLink("?utm_source=email"), null);
  assert.equal(askFromLink(`?ask=${"x".repeat(900)}`)!.length, ASK_MAX);
  assert.equal(withoutAsk("/", "?ask=hi&utm_source=email"), "/?utm_source=email");
  assert.equal(withoutAsk("/", "?ask=hi"), "/");
  assert.equal(withoutAsk("/", "?ask=hi&from=chase-overdue-invoices"), "/");
  assert.equal(new URL(appLink(owner, "/routines", "tip_routines")).searchParams.get("ask"), null);
});

// ─────────────── when each is due ───────────────

// The trial from lifecycle.test.ts: started Nov 16 at 3:30 PM in Chicago, ends Nov 30. 9 AM CST is 15:00 UTC.
const ENDS = "2026-11-30T21:30:00.000Z";
const trial: LifecycleWorkspace = { id: "w1", plan: "trial", status: "trialing", trial_ends_at: ENDS, timezone: "America/Chicago", created_at: "2026-11-16T21:30:00.000Z" };
const paid: LifecycleWorkspace = { id: "w2", plan: "base", status: "active", trial_ends_at: "2026-10-01T00:00:00Z", period_start: "2026-11-10T00:00:00.000Z", timezone: "America/Chicago", created_at: "2026-09-01T00:00:00Z" };
// The welcome is due for its first two days on every run (the email log sends it once), so most tests leave it out.
const due = (ws: LifecycleWorkspace, iso: string, usage: Usage | null = fresh()) => dueEmails(ws, { now: T(iso), spentUsd: 0, usage }).filter((d) => d.kind !== "welcome");
const kinds = (ws: LifecycleWorkspace, iso: string, usage: Usage | null = fresh()) => due(ws, iso, usage).map((d) => d.kind);

test("the welcome goes in the first two days of a workspace, and never to an expired one", () => {
  const welcome = (ws: LifecycleWorkspace, iso: string) => dueEmails(ws, { now: T(iso), spentUsd: 0, usage: fresh() }).map((d) => d.kind).includes("welcome");
  assert.equal(welcome(trial, "2026-11-16T22:00:00Z"), true);
  assert.equal(welcome(trial, "2026-11-18T22:00:00Z"), false);
  assert.equal(welcome({ ...trial, trial_ends_at: "2026-11-16T22:00:00Z" }, "2026-11-17T09:00:00Z"), false);
});

test("a trial tip goes at 9 AM on each tip day: the first topic not had and not already done", () => {
  // Nov 17 is day 1.
  assert.deepEqual(due(trial, "2026-11-17T15:00:00Z"), [{ kind: "tip_knowledge", periodKey: "2026-11-30", topic: "knowledge" }]);
  assert.deepEqual(kinds(trial, "2026-11-17T14:59:00Z"), [], "not before 9 AM");
  assert.deepEqual(kinds(trial, "2026-11-17T15:00:00Z", fresh({ knowledge: 2 })), ["tip_apps"], "already has knowledge");
  assert.deepEqual(kinds(trial, "2026-11-17T15:00:00Z", fresh({ sent: [{ kind: "tip_knowledge", at: "2026-11-16T15:00:00Z" }] })), ["tip_apps"], "already had that tip");
  // Day 6 (Nov 22) is the day 7 email's.
  assert.deepEqual(kinds(trial, "2026-11-22T15:00:00Z"), ["trial_day7"]);
  // No usage read means no tip.
  assert.deepEqual(kinds(trial, "2026-11-17T15:00:00Z", null), []);
});

test("nextTrialTip and weeklyTopic skip what the workspace already does", () => {
  assert.equal(nextTrialTip(fresh({ knowledge: 1, apps: 1, agents: ["support", "social"] })), "forms");
  const everything = fresh({ knowledge: 1, apps: 1, routines: 1, approvalsDone: 1, texting: true, social: true, agents: ["support", "forms", "sales", "email", "seo"] });
  assert.equal(nextTrialTip(everything), null);
  // The weekly tip still has topics a workspace can't mark as done.
  const t = weeklyTopic(everything, "2026-11-26");
  assert.ok(t && ["faq", "quotes", "winback", "keywords", "meetings", "report", "extension", "teamemail"].includes(t));
  assert.notEqual(weeklyTopic(everything, "2026-11-26"), weeklyTopic(everything, "2026-12-03"), "a different one next week");
});

test("at most one optional email in 20 hours, and the digest comes first", () => {
  assert.deepEqual(kinds(trial, "2026-11-17T15:00:00Z", fresh({ sent: [{ kind: "weekly_digest", at: "2026-11-17T01:00:00Z" }] })), []);
  assert.deepEqual(kinds(trial, "2026-11-17T15:00:00Z", fresh({ sent: [{ kind: "trial_day7", at: "2026-11-17T01:00:00Z" }] })), ["tip_knowledge"], "trial emails don't count");
  // Monday Nov 23 is day 7, a tip day, and the digest's day.
  assert.deepEqual(kinds(trial, "2026-11-23T15:00:00Z").filter(isOptional), ["weekly_digest"]);
  assert.ok(isOptional("tip_seo") && isOptional("winback_4") && !isOptional("welcome") && !isOptional("payment_failed"));
});

test("the first-chat nudge goes a day after signup when no chat was started", () => {
  const young = { ...trial, created_at: "2026-11-16T00:00:00Z" };
  assert.ok(kinds(young, "2026-11-17T01:00:00Z").includes("nudge_first_chat"));
  assert.ok(!kinds(young, "2026-11-17T01:00:00Z", fresh({ chats: 1 })).includes("nudge_first_chat"));
  assert.ok(!kinds(young, "2026-11-16T20:00:00Z").includes("nudge_first_chat"), "not in the first day");
});

test("the approvals nudge goes in the 9 AM hour when something has waited over a day", () => {
  const waiting = fresh({ waiting: { id: 42, at: "2026-11-24T12:00:00Z", agent: "social", count: 2 } });
  assert.deepEqual(due(paid, "2026-11-25T15:10:00Z", waiting), [{ kind: "nudge_approvals", periodKey: "approval_42" }]);
  assert.deepEqual(kinds(paid, "2026-11-25T17:00:00Z", waiting), [], "only in the 9 AM hour");
  assert.deepEqual(kinds(paid, "2026-11-25T15:10:00Z", fresh({ waiting: { id: 42, at: "2026-11-25T01:00:00Z", agent: "social", count: 1 } })), [], "less than a day");
});

test("an approval the owner was already reminded about doesn't hold back the weekly tip", () => {
  const waiting = { id: 42, at: "2026-11-20T12:00:00Z", agent: "social" as const, count: 1 };
  const reminded = [{ kind: "nudge_approvals", key: "approval_42", at: "2026-11-21T15:00:00Z" }];
  assert.deepEqual(kinds(paid, "2026-11-26T15:10:00Z", fresh({ waiting, sent: reminded })), ["weekly_tip"]);
  // Another approval still gets its reminder.
  assert.deepEqual(kinds(paid, "2026-11-26T15:10:00Z", fresh({ waiting: { ...waiting, id: 43 }, sent: reminded })), ["nudge_approvals"]);
});

test("a paid workspace gets a weekly tip on Thursday morning", () => {
  const [d] = due(paid, "2026-11-26T15:00:00Z");
  assert.equal(d.kind, "weekly_tip");
  assert.equal(d.periodKey, "2026-11-26");
  assert.ok(TOPICS.some((t) => t.id === d.topic));
  assert.deepEqual(kinds(paid, "2026-11-25T15:00:00Z"), [], "not on Wednesday");
});

test("win-backs go 4, 7, 14 and 30 days after a trial ended with no plan", () => {
  const ended = { ...trial, status: "canceled" };
  const wb = (ws: LifecycleWorkspace, iso: string) => kinds(ws, iso, null).filter((k) => k.startsWith("winback_"));
  assert.deepEqual(wb(ended, "2026-12-04T14:59:00Z"), []);
  assert.deepEqual(wb(ended, "2026-12-04T15:00:00Z"), ["winback_4"]);
  // trial_ended's window is over by then, so the two never go out together.
  assert.deepEqual(kinds(ended, "2026-12-04T15:00:00Z", null), ["winback_4"]);
  assert.deepEqual(wb(ended, "2026-12-07T15:00:00Z"), ["winback_7"]);
  assert.deepEqual(wb(ended, "2026-12-14T15:00:00Z"), ["winback_14"]);
  assert.deepEqual(wb(ended, "2026-12-30T15:00:00Z"), ["winback_30"]);
  assert.deepEqual(wb(ended, "2027-01-10T15:00:00Z"), []);
  assert.deepEqual(wb({ ...ended, status: "incomplete" }, "2026-12-04T15:00:00Z"), [], "a payment still going through");
  assert.deepEqual(wb({ ...paid, plan: "base", status: "canceled" }, "2026-12-04T15:00:00Z"), [], "a paid plan that ended");
});

test("payment_failed goes once per billing period while the payment is past due", () => {
  assert.deepEqual(due({ ...paid, status: "past_due" }, "2026-11-20T03:00:00Z", null), [{ kind: "payment_failed", periodKey: "base:2026-11-10" }]);
});

test("usage is read during the trial, in the first days and in the 9 AM hour", () => {
  assert.equal(needsUsage(trial, T("2026-11-20T03:00:00Z")), true);
  assert.equal(needsUsage(paid, T("2026-11-20T03:00:00Z")), false);
  assert.equal(needsUsage(paid, T("2026-11-20T15:30:00Z")), true);
  assert.equal(needsUsage({ ...trial, trial_ends_at: "2026-11-01T00:00:00Z" }, T("2026-11-20T15:30:00Z")), false);
});
