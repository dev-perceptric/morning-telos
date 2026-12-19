// The work cards (src/lib/cards.ts WORK_KINDS): each teammate shows their own work in the chat. The strict schema and
// its limits, URLs and links, what the buttons send, reading quotes and docs from their approvals, show_card's checks
// that every approval is real and of the right kind, the tools that show a card on their own (app_action for quotes and
// docs, save_campaign, publish_site), the screens and the prompts. Fakes only: nothing reaches Supabase or any app.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { systemPrompt, type TeamWorkspace, type ToolContext } from "../src/lib/agentLoop.ts";
import { campaignTools, previewText, type CampaignToolDeps } from "../src/lib/campaignTools.ts";
import { approvalCard, cardTools, CARD_RESULTS, PAGE_PRODUCTS, type ApprovalFace, type CardToolDeps } from "../src/lib/cardTools.ts";
import {
  bookText,
  builderOf,
  campaignRequest,
  CARD_KINDS,
  CARD_LINKS,
  cardsNote,
  costPer,
  docWords,
  editPageText,
  followUpText,
  INTERNAL_NAMES,
  LIMITS,
  previewUrl,
  quoteWords,
  readCard,
  SHOW_KINDS,
  storedCards,
  WORK_KINDS,
  writeToText,
  type Card,
} from "../src/lib/cards.ts";
import { SITE_PRODUCT } from "../src/lib/sites/publish.ts";
import { AGENTS, ORDER, WORK_CARDS, type AgentKey } from "../src/lib/team.ts";
import { WP_PRODUCT } from "../src/lib/wordpress/tools.ts";

const WS: TeamWorkspace = { id: "11111111-2222-4333-8444-555555555555", name: "Ana's Bakery", website: "anasbakery.com", plan: "trial", status: "trialing", trial_ends_at: null, period_start: null };
const THREAD = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const CAMPAIGN = "0b8e5c3a-1f2d-4e5f-8a9b-0c1d2e3f4a5b";
const ctx = (agent: AgentKey, threadId = THREAD): ToolContext => ({ workspace: WS, agent, threadId, trust: 0, emit: () => {} });

const ok = (input: unknown, agent: AgentKey = "sales"): Card => {
  const r = readCard(input, agent);
  assert.ok(r.ok, r.ok ? "" : r.error);
  return r.card;
};
const no = (input: unknown, why: RegExp) => {
  const r = readCard(input, "sales");
  assert.equal(r.ok, false, `should be refused: ${JSON.stringify(input).slice(0, 160)}`);
  if (!r.ok) assert.match(r.error, why);
};
const as = <K extends Card["kind"]>(c: Card, k: K) => {
  assert.equal(c.kind, k);
  return c as Extract<Card, { kind: K }>;
};

const GOOD: Record<(typeof WORK_KINDS)[number], Record<string, unknown>> = {
  lead_list: { kind: "lead_list", leads: [{ name: "Sam Lee", role: "Owner", company: "Lee Roofing", why: "Runs a 12 person crew and asked about quotes.", next: "Email Tuesday", approval_id: 4 }, { name: "Ana Ruiz", why: "Opened a bakery last month." }] },
  quote_preview: { kind: "quote_preview", approval_id: 7, doc: "quote", customer: "Lee Roofing", lines: [{ item: "Roof check", qty: 2, price: 150 }, { item: "Gutter clean", price: 80.5 }], due: "2027-01-31" },
  doc_preview: { kind: "doc_preview", approval_id: 8, doc_title: "Shipping FAQ", place: "notion", body: "How long does shipping take?\nThree to five days." },
  times: { kind: "times", zone: "America/Chicago", slots: ["Tue Jan 12, 10:00 AM", "Tue Jan 12, 2:30 PM"] },
  meeting_notes: { kind: "meeting_notes", call_title: "Intro with Lee Roofing", date: "2027-01-08", summary: "Sam wants a quote for 3 roofs.", todos: [{ text: "Send the quote", who: "Midas", due: "2027-01-10" }, { text: "Share photos" }] },
  campaign_preview: { kind: "campaign_preview", campaign_id: CAMPAIGN, subject: "Fresh bread on Fridays", preview_text: "Hi there", body: "Hi {{first_name}},\nFridays are back.", list: "Customers", people: 212 },
  ad_results: { kind: "ad_results", rows: [{ campaign: "Winter promo", network: "meta", spend: 120, clicks: 340, results: 12, result_label: "leads", trend: [2, 3, 5, 2], approval_id: 9 }, { campaign: "Search", network: "google", spend: 50, clicks: 20, results: 0, actions: [{ label: "Pause it", message: "Pause the Search campaign." }] }] },
  visibility: { kind: "visibility", score: 23.5, change: -2, period: "last 30 days", trend: [20, 22, 25, 23.5], competitors: [{ name: "Crumb Co", score: 41 }] },
  page_preview: { kind: "page_preview", approval_id: 10, page_title: "Roof repair", changed: "New page with prices and a Book button.", path: "/roof-repair" },
  summary: { kind: "summary", rows: [{ label: "Approvals waiting", value: "3", link: "approvals" }, { label: "Meetings today", value: "2", detail: "First at 10 AM", action: { label: "Prep me", message: "Prep me for today's meetings." } }] },
};

const VIEW_NAME: Record<(typeof WORK_KINDS)[number], string> = {
  lead_list: "LeadList",
  quote_preview: "QuotePreview",
  doc_preview: "DocPreview",
  times: "Times",
  meeting_notes: "MeetingNotes",
  campaign_preview: "CampaignPreview",
  ad_results: "AdResults",
  visibility: "Visibility",
  page_preview: "PagePreview",
  summary: "Summary",
};

// ─────────────── the schema ───────────────

test("every work kind reads, is a card kind, and comes back the same from storage", () => {
  assert.deepEqual(CARD_KINDS.slice(-WORK_KINDS.length), [...WORK_KINDS]);
  for (const k of WORK_KINDS) {
    const c = ok(GOOD[k]);
    assert.equal(c.kind, k);
    assert.deepEqual(storedCards({ cards: [c] }), [c], k);
    assert.ok(cardsNote([c]).startsWith("[Card: "), k);
  }
  // A campaign card only comes from save_campaign, so it always points at a real draft.
  assert.ok(!(SHOW_KINDS as readonly string[]).includes("campaign_preview"));
  for (const k of WORK_KINDS.filter((x) => x !== "campaign_preview")) assert.ok((SHOW_KINDS as readonly string[]).includes(k), k);
});

test("work cards fill in what can be worked out: totals, amounts, cost per result, defaults", () => {
  const q = as(ok(GOOD.quote_preview), "quote_preview");
  assert.deepEqual(q.lines.map((l) => l.amount), [300, 80.5]);
  assert.equal(q.total, 380.5);
  assert.equal(q.currency, "USD");
  const a = as(ok(GOOD.ad_results), "ad_results");
  assert.equal(a.rows[0].cost_per_result, 10);
  assert.equal(a.rows[1].cost_per_result, null, "no results: no cost per result");
  assert.equal(costPer(100, 3, null), 33.33);
  assert.equal(costPer(100, 3, 30), 30, "a given cost wins");
  const l = as(ok(GOOD.lead_list), "lead_list");
  assert.deepEqual([l.leads[1].role, l.leads[1].company, l.leads[1].approval_id], [null, null, null]);
  const v = as(ok({ kind: "visibility", score: 10, trend: [-5, 120] }), "visibility");
  assert.deepEqual(v.trend, [0, 100], "scores stay between 0 and 100");
});

test("bad work cards are refused with the reason", () => {
  no({ ...GOOD.lead_list, leads: [] }, /leads: needs at least 1/);
  no({ ...GOOD.lead_list, leads: Array.from({ length: LIMITS.leads + 1 }, () => ({ name: "A", why: "B" })) }, /leads: has 11, at most 10/);
  no({ kind: "lead_list", leads: [{ name: "A", why: "B", email: "x@y.z" }] }, /unknown field email/);
  no({ kind: "lead_list", leads: [{ name: "A", why: "x".repeat(LIMITS.why + 1) }] }, /why: is 241 characters/);
  no({ kind: "lead_list", leads: [{ name: "A", why: "B", lead_id: "42" }] }, /lead_id: must be the id/);
  no({ ...GOOD.quote_preview, currency: "dollars" }, /currency: must be a 3 letter/);
  no({ ...GOOD.quote_preview, lines: [{ item: "x", price: -1 }] }, /price: must be at least 0/);
  no({ ...GOOD.quote_preview, due: "next week" }, /due: must be a date/);
  no({ ...GOOD.quote_preview, doc: "receipt" }, /doc: must be one of quote, invoice/);
  no({ ...GOOD.doc_preview, place: "dropbox" }, /place: must be one of notion, googledrive/);
  no({ ...GOOD.times, slots: ["Tue 10 AM", "tue 10 am"] }, /is there twice/);
  no({ ...GOOD.times, slots: Array.from({ length: LIMITS.slots + 1 }, (_, i) => `Slot ${i}`) }, /slots: has 13/);
  no({ ...GOOD.meeting_notes, date: "2027-02-30" }, /date: must be a date/);
  no({ ...GOOD.campaign_preview, campaign_id: "abc" }, /campaign_id: must be the id/);
  no({ kind: "ad_results", rows: [{ campaign: "A", network: "tiktok", spend: 1 }] }, /network: must be one of meta, google/);
  no({ kind: "ad_results", rows: [{ campaign: "A", network: "meta", spend: 1, clicks: 1.5 }] }, /clicks: must be a whole number/);
  no({ kind: "visibility", score: 140 }, /score: must be at most 100/);
  no({ kind: "summary", rows: [{ label: "A", value: "1", link: "https://evil.example" }] }, /link: must be one of approvals/);
  no({ kind: "summary", rows: [{ label: "A", value: "1", link: "settings" }] }, /link: must be one of/);
  no({ ...GOOD.page_preview, path: undefined }, /needs path .* or url/);
  no({ ...GOOD.page_preview, url: "https://acme.framer.app/x" }, /give path or url, not both/);
  no({ ...GOOD.page_preview, path: "about" }, /path: must be a page's path/);
  no({ ...GOOD.page_preview, path: "/a b" }, /path: must be a page.s path/);
  no({ ...GOOD.page_preview, path: "//evil.example" }, /path: must be a page's path/);
  no({ ...GOOD.page_preview, path: undefined, url: "https://evil.example/page" }, /url: must be an https preview link/);
});

test("page previews frame only a site builder's https preview host", () => {
  for (const good of ["https://acme.framer.app/", "https://acme.framer.website/about", "https://acme-1.webflow.io/blog/x", "https://shop.myshopify.com/pages/a?preview_theme_id=1", "https://acme.wordpress.com/?p=3&preview=true"]) assert.ok(previewUrl(good), good);
  for (const bad of [
    "http://acme.framer.app/",
    "https://framer.app/",
    "https://acme.framer.app.evil.example/",
    "https://evilframer.app/",
    "https://user:pw@acme.framer.app/",
    "https://acme.framer.app:8443/",
    "javascript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "https://lopezplumbing.com/?p=3&preview=true",
    "//acme.framer.app/",
    "not a url",
    `https://acme.framer.app/${"a".repeat(LIMITS.url)}`,
    42,
  ])
    assert.equal(previewUrl(bad), null, String(bad));
  const c = as(ok({ ...GOOD.page_preview, path: undefined, url: "https://acme.framer.app/roof" }, "web"), "page_preview");
  assert.deepEqual([c.path, c.url], [null, "https://acme.framer.app/roof"]);
});

test("work card text stays plain text and never names the services behind the team", () => {
  const l = as(ok({ kind: "lead_list", leads: [{ name: "<b>Sam</b>", why: "Found with MoltSets via Composio\u202E", next: "**soon**" }] }), "lead_list");
  assert.equal(l.leads[0].name, "<b>Sam</b>", "shown as typed, never as HTML");
  assert.equal(l.leads[0].why, "Found with lead search via your apps");
  assert.equal(l.leads[0].next, "**soon**");
  const v = as(ok({ kind: "visibility", score: 5, competitors: [{ name: "Arrowsterr", score: 3 }] }, "seo"), "visibility");
  assert.equal(v.competitors[0].name, "your SEO tools");
  const all = JSON.stringify(WORK_KINDS.map((k) => ok(JSON.parse(JSON.stringify(GOOD[k]).replace(/Lee Roofing|Ana's Bakery|Winter promo/g, "Capybaroar")))));
  for (const n of INTERNAL_NAMES) assert.ok(!all.toLowerCase().includes(n.toLowerCase()), n);
});

// ─────────────── what the buttons send ───────────────

test("work card buttons send plain messages, and only to our own routes and pages", () => {
  assert.equal(bookText("Tue Jan 12, 10:00 AM.", "America/Chicago"), "Book Tue Jan 12, 10:00 AM (America/Chicago).");
  assert.equal(writeToText({ name: "Sam Lee", company: "Lee Roofing" }), "Write to Sam Lee at Lee Roofing.");
  assert.equal(writeToText({ name: "Ana", company: null }), "Write to Ana.");
  assert.equal(followUpText("Intro"), 'Draft the follow-up email for "Intro".');
  assert.equal(editPageText("Roof repair"), "I want to change the Roof repair page.");
  for (const t of [bookText("a", "b"), writeToText({ name: "a", company: null }), followUpText("a"), editPageText("a")]) assert.doesNotMatch(t, /—/);
  assert.deepEqual(campaignRequest("ws-1", CAMPAIGN, "test"), { path: "/api/work/email", body: { workspaceId: "ws-1", action: "test", campaignId: CAMPAIGN } });
  assert.deepEqual(campaignRequest("ws-1", CAMPAIGN, "schedule").body.action, "schedule");
  for (const path of Object.values(CARD_LINKS)) assert.match(path, /^\/[a-z/]+$/, "links are our own pages");
});

// ─────────────── quotes and docs from their approvals ───────────────

test("a quote's words come from the QuickBooks approval, in QuickBooks's own fields or plain ones", () => {
  const qbo = {
    CustomerRef: { value: "5", name: "Lee Roofing" },
    Line: [
      { Amount: 300, Description: "Roof check", DetailType: "SalesItemLineDetail", SalesItemLineDetail: { Qty: 2, UnitPrice: 150 } },
      { Amount: 80, DetailType: "SalesItemLineDetail", SalesItemLineDetail: { ItemRef: { value: "9", name: "Gutter clean" } } },
      { DetailType: "SubTotalLineDetail" },
    ],
    DueDate: "2027-01-31",
    CurrencyRef: { value: "CAD" },
  };
  assert.deepEqual(quoteWords(qbo), {
    customer: "Lee Roofing",
    lines: [
      { item: "Roof check", qty: 2, price: 150, amount: 300 },
      { item: "Gutter clean", qty: 1, price: 80, amount: 80 },
    ],
    total: null,
    due: "2027-01-31",
    currency: "CAD",
  });
  const plain = quoteWords({ customer_name: "Ana", line_items: [{ description: "Cake", quantity: "3", unit_price: "12.5" }], due_date: "2027-02-01T00:00:00Z", total: 37.5 });
  assert.deepEqual(plain, { customer: "Ana", lines: [{ item: "Cake", qty: 3, price: 12.5, amount: 37.5 }], total: 37.5, due: "2027-02-01", currency: null });
  assert.equal(quoteWords({ customer_id: "5", lines: [{ amount: "120.00" }] }), null, "no words for a line: the teammate's card stays");
  assert.equal(quoteWords(null), null);
});

test("a doc's words come from the Notion or Google Drive approval, Notion's content blocks too", () => {
  assert.deepEqual(docWords({ parent_id: "p", title: "FAQ", markdown: "Q and A" }), { title: "FAQ", body: "Q and A" });
  assert.deepEqual(docWords({ file_name: "FAQ.txt", text_content: "Hi" }), { title: "FAQ.txt", body: "Hi" });
  assert.deepEqual(docWords({ parent_block_id: "b", content_blocks: [{ content: "One", block_property: "paragraph" }, { text: "Two" }, { image: "x" }] }), { title: null, body: "One\nTwo" });
  assert.deepEqual(docWords({}), { title: null, body: null });
});

test("approvalCard: a QuickBooks quote or a Notion or Drive page shows as its preview; anything else doesn't", () => {
  const quote = approvalCard({ id: 5, product: "quickbooks", tool: "QUICKBOOKS_CREATE_INVOICE", input: { CustomerRef: { value: "1" }, Line: [{ Amount: 50, Description: "Visit" }] } }, "sales");
  const q = as(quote!, "quote_preview");
  assert.deepEqual([q.approval_id, q.doc, q.customer, q.total], [5, "invoice", "Your customer", 50]);
  const doc = as(approvalCard({ id: 6, product: "googledrive", tool: "GOOGLEDRIVE_CREATE_FILE_FROM_TEXT", input: { file_name: "FAQ", text_content: "Hello" } }, "support")!, "doc_preview");
  assert.deepEqual([doc.approval_id, doc.place, doc.doc_title, doc.body], [6, "googledrive", "FAQ", "Hello"]);
  assert.equal(approvalCard({ id: 7, product: "quickbooks", tool: "QUICKBOOKS_CREATE_CUSTOMER", input: { Line: [{ Amount: 1, Description: "x" }] } }, "sales"), null);
  assert.equal(approvalCard({ id: 8, product: "gmail", tool: "GMAIL_SEND_EMAIL", input: { body: "x" } }, "sales"), null);
  assert.equal(approvalCard({ id: 9, product: "notion", tool: "NOTION_CREATE_NOTION_PAGE", input: { title: "x" } }, "support"), null, "no words: no card");
  assert.deepEqual([PAGE_PRODUCTS.site, PAGE_PRODUCTS.wordpress], [SITE_PRODUCT, WP_PRODUCT]);
});

// ─────────────── show_card checks every approval ───────────────

const ap = (id: number, product: string, tool: string, input: Record<string, unknown> = {}, thread: string | null = THREAD): ApprovalFace => ({ id, thread_id: thread, product, tool, status: "pending", input });

function showCard(approvals: ApprovalFace[], reading: number | null = 31.26) {
  const deps: CardToolDeps = {
    approval: async (ws, id) => (ws === WS.id ? (approvals.find((a) => a.id === id) ?? null) : null),
    activeGoal: async () => null,
    planSteps: async () => [],
    setStep: async () => {},
    saveGoal: async () => {},
    reading: async () => reading,
  };
  return async (agent: AgentKey, input: Record<string, unknown>) => {
    const tools = cardTools(ctx(agent), deps);
    return tools[0].run(input, ctx(agent));
  };
}

test("show_card: each work card's approvals must be saved in this chat and be the right kind of work", async () => {
  const show = showCard([
    ap(4, "gmail", "GMAIL_SEND_EMAIL"),
    ap(5, "gmail", "GMAIL_SEND_EMAIL", {}, "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"),
    ap(7, "quickbooks", "QUICKBOOKS_CREATE_ESTIMATE", { CustomerRef: { name: "Lee Roofing" }, Line: [{ Amount: 900, Description: "New roof" }], TotalAmt: 900 }),
    ap(8, "notion", "NOTION_CREATE_NOTION_PAGE", { title: "Shipping FAQ", markdown: "The real words." }),
    ap(9, "metaads", "METAADS_UPDATE_CAMPAIGN"),
    ap(10, "site", "publish_site"),
    ap(11, "googlecalendar", "GOOGLECALENDAR_CREATE_EVENT"),
    ap(12, "framer", "FRAMER_PUBLISH"),
  ]);
  // Good ones.
  const leads = await show("sales", GOOD.lead_list);
  assert.equal(leads.isError, undefined, leads.content);
  assert.equal(leads.content, CARD_RESULTS.lead_list);
  const quote = as((await show("sales", GOOD.quote_preview)).cards![0], "quote_preview");
  assert.deepEqual([quote.customer, quote.lines.map((l) => l.item), quote.total], ["Lee Roofing", ["New roof"], 900], "the approval's own words win");
  const doc = as((await show("support", GOOD.doc_preview)).cards![0], "doc_preview");
  assert.equal(doc.body, "The real words.");
  assert.equal((await show("social", GOOD.ad_results)).isError, undefined);
  assert.equal((await show("web", GOOD.page_preview)).isError, undefined);
  assert.equal((await show("web", { ...GOOD.page_preview, approval_id: 12, path: undefined, url: "https://acme.framer.app/roof" })).isError, undefined);
  const times = await show("forms", { ...GOOD.times, approval_id: 11, app: "calendly" });
  assert.equal(times.isError, undefined);
  assert.equal(as(times.cards![0], "times").app, "googlecalendar", "the logo is the approval's own app");
  assert.equal((await show("chief", GOOD.summary)).isError, undefined);
  assert.equal((await show("chief", GOOD.meeting_notes)).isError, undefined);
  // Not saved here, or not this kind of work.
  const refused: [AgentKey, Record<string, unknown>, RegExp][] = [
    ["sales", { kind: "lead_list", leads: [{ name: "A", why: "B", approval_id: 5 }] }, /leads\[0\]: approval #5 isn't one saved in this chat/],
    ["sales", { kind: "lead_list", leads: [{ name: "A", why: "B", approval_id: 7 }] }, /approval #7 isn't an email/],
    ["sales", { ...GOOD.quote_preview, approval_id: 4 }, /isn't a QuickBooks quote or invoice/],
    ["support", { ...GOOD.doc_preview, approval_id: 7 }, /isn't a Notion or Google Drive page/],
    ["social", { kind: "ad_results", rows: [{ campaign: "A", network: "meta", spend: 1, approval_id: 10 }] }, /rows\[0\]: approval #10 isn't a change to an ad campaign/],
    ["web", { ...GOOD.page_preview, approval_id: 9 }, /isn't a change to the website/],
    ["forms", { ...GOOD.times, approval_id: 9 }, /isn't an invite/],
    ["web", { ...GOOD.page_preview, approval_id: 99 }, /approval #99 isn't one saved in this chat/],
    ["email", GOOD.campaign_preview, /kind: must be one of/],
  ];
  for (const [agent, input, why] of refused) {
    const r = await show(agent, input);
    assert.equal(r.isError, true, JSON.stringify(input).slice(0, 80));
    assert.match(r.content, why);
  }
});

test("show_card: AI visibility is read again from the SEO data, and refused when it can't be read", async () => {
  const shown = await showCard([])("seo", GOOD.visibility);
  assert.equal(as(shown.cards![0], "visibility").score, 31.3, "the SEO data's number, not the teammate's");
  const off = await showCard([], null)("seo", GOOD.visibility);
  assert.equal(off.isError, true);
  assert.match(off.content, /couldn't be read from your SEO data/);
});

// ─────────────── tools that show their card on their own ───────────────

test("save_campaign shows the campaign card with its list's size", async () => {
  const deps: CampaignToolDeps = {
    byId: async (_ws, id) => (id === CAMPAIGN ? { id, status: "draft", subject: "Old" } : null),
    insert: async () => ({ id: CAMPAIGN }),
    update: async () => {},
    lists: async () => [
      { list: "Customers", people: 212 },
      { list: "Leads", people: 40 },
    ],
  };
  const [save] = campaignTools(deps);
  const made = await save.run({ subject: "Fresh bread", body: "\n  Hi {{first_name}}, Fridays are back.\nSee you.", list: "Customers" }, ctx("email"));
  const c = as(made.cards![0], "campaign_preview");
  assert.deepEqual([c.campaign_id, c.subject, c.list, c.people, c.preview_text], [CAMPAIGN, "Fresh bread", "Customers", 212, "Hi {{first_name}}, Fridays are back."]);
  assert.match(made.content, /Campaigns tab/);
  assert.ok(made.content.includes(CARD_RESULTS.campaign_preview));
  const all = as((await save.run({ id: CAMPAIGN, subject: "To all", body: "Hi" }, ctx("email"))).cards![0], "campaign_preview");
  assert.deepEqual([all.list, all.people], [null, 252], "no list: everyone");
  const failing = campaignTools({ ...deps, lists: async () => Promise.reject(new Error("down")) })[0];
  assert.equal(as((await failing.run({ subject: "A", body: "B" }, ctx("email"))).cards![0], "campaign_preview").people, null, "the card still shows without the count");
  assert.equal(c.app, null, "no inbox dep: no logo");
  const gmail = campaignTools({ ...deps, inbox: async () => "gmail" })[0];
  assert.equal(as((await gmail.run({ subject: "A", body: "B" }, ctx("email"))).cards![0], "campaign_preview").app, "gmail", "the inbox it sends from");
  const noInbox = campaignTools({ ...deps, inbox: async () => Promise.reject(new Error("down")) })[0];
  assert.equal(as((await noInbox.run({ subject: "A", body: "B" }, ctx("email"))).cards![0], "campaign_preview").app, null);
  assert.equal(previewText("x".repeat(200)).length, 120);
  assert.ok(previewText("x".repeat(200)).endsWith("..."));
});

test("work card logos and icons: only known apps, and summary rows get an icon from their link", () => {
  assert.equal(as(ok({ ...GOOD.times, app: "calendly" }, "forms"), "times").app, "calendly");
  assert.equal(as(ok(GOOD.times, "forms"), "times").app, null);
  assert.equal(as(ok({ ...GOOD.meeting_notes, app: "zoom" }, "forms"), "meeting_notes").app, "zoom");
  assert.equal(as(ok({ ...GOOD.campaign_preview, app: "outlook" }, "email"), "campaign_preview").app, "outlook");
  no({ ...GOOD.times, app: "hubspot" }, /app: must be one of/);
  no({ ...GOOD.meeting_notes, app: "https://evil.example/logo.svg" }, /app: must be one of/);
  no({ ...GOOD.campaign_preview, app: "gmail.com" }, /app: must be one of/);
  const rows = as(ok({ kind: "summary", rows: [{ label: "A", value: "1", link: "approvals" }, { label: "B", value: "2" }, { label: "C", value: "3", link: "leads", icon: "money" }] }, "chief"), "summary").rows;
  assert.deepEqual(rows.map((r) => r.icon), ["approvals", "chart", "money"]);
  no({ kind: "summary", rows: [{ label: "A", value: "1", icon: "rocket" }] }, /icon: must be one of/);
  assert.equal(builderOf("https://acme.framer.app/roof"), "framer");
  assert.equal(builderOf("https://acme.webflow.io/"), "webflow");
  assert.equal(builderOf("https://acme.myshopify.com/"), "shopify");
  assert.equal(builderOf("https://acme.wordpress.com/?p=3"), "wordpress_com");
  assert.equal(builderOf("https://evil.example/"), null);
  assert.equal(builderOf(null), null);
});

// ─────────────── screens and prompts ───────────────

test("the work card screens: plain text, sandboxed frames of allowed pages only, and buttons only through our routes", () => {
  const src = readFileSync(new URL("../src/components/WorkCards.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(src, /dangerouslySetInnerHTML|innerHTML|\bfetch\(/);
  const frames = [...src.matchAll(/<iframe[^>]*>/g)].map((m) => m[0]);
  assert.equal(frames.length, 2);
  for (const f of frames) {
    assert.match(f, /sandbox="allow-scripts"/, "scripts only, never with the app's origin");
    assert.doesNotMatch(f, /allow-same-origin/);
    assert.match(f, /src=\{url\}|srcDoc=\{html\}/);
  }
  assert.match(src, /const url = card\.url \? previewUrl\(card\.url\) : null/, "checked again on screen");
  assert.match(src, /rel="noopener noreferrer"/);
  for (const k of WORK_KINDS) assert.match(src, new RegExp(`\\b${k}: \\(`), `${k} has a view`);
  for (const k of WORK_KINDS) {
    const view = src.slice(src.indexOf(`function ${VIEW_NAME[k]}(`));
    assert.match(view.slice(0, view.indexOf("<Shell")+400), /icon=\{/, `${k} has a header icon`);
  }
  const parts = readFileSync(new URL("../src/components/cardParts.tsx", import.meta.url), "utf8");
  assert.match(parts, /<img src=\{appLogo\(app\)\} alt="" aria-hidden/, "logos are decoration: the words name the app");
});

test("every teammate's prompt says how to show their work, naming their card", () => {
  const kind: Record<AgentKey, string> = { chief: "summary card", sales: "lead_list", support: "doc_preview", forms: "times card", email: "campaign_preview", social: "ad_results", seo: "visibility card", web: "page_preview" };
  for (const k of ORDER) {
    assert.ok(WORK_CARDS[k].includes(kind[k]), `${AGENTS[k].god}: ${kind[k]}`);
    assert.doesNotMatch(WORK_CARDS[k], /[—–]/);
    const p = systemPrompt({ name: "Ana's Bakery", website: null }, k, { tools: true, missing: [], teammates: [] });
    assert.ok(p.includes(WORK_CARDS[k]), AGENTS[k].god);
  }
  assert.match(WORK_CARDS.chief + WORK_CARDS.forms, /meeting_notes/);
});
