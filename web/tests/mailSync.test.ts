// The inbox sync over several reads (src/lib/mailSync.ts), against a small Gmail or Outlook that remembers what's in
// it, and a small database: nothing is missed, nothing that failed is forgotten, and Telos knows its own drafts.
import assert from "node:assert/strict";
import { test } from "node:test";
import { AppSetupError, needsReconnect, runTool } from "../src/lib/composio/actions.ts";
import { SORT_SYSTEM } from "../src/lib/mail.ts";
import { DRAFTS_PER_SYNC, DRAFTS_QUEUED, MailPause, MAX_TRIES, syncMailbox, writeDraft, type Box, type MailDeps } from "../src/lib/mailSync.ts";

const START = Date.parse("2026-12-26T10:00:00Z");
const MIN = 60_000;
type Msg = { id: string; t: string; at: string; labels?: string[]; from?: string; replyTo?: string; text?: string; folder?: string };
type Row = Record<string, unknown>;

function world(mail: Msg[], o: { app?: "gmail" | "outlook"; box?: Partial<Box> } = {}) {
  let now = START;
  let n = 0;
  const box: Box = { id: "b", workspace_id: "w", user_id: "u", toolkit: o.app ?? "gmail", address: "ana@x.test", organize: true, drafts: true, voice: "Short.", voice_at: new Date(START).toISOString(), labels: { reply: "L_reply", waiting: "L_waiting" }, synced_to: null, gap_from: null, gap_to: null, trash_checked_at: null, ...o.box };
  const rows = new Map<string, Row>();
  const ran: { slug: string; args: Row }[] = [];
  /** Runs before an action: throw to fail it, or return an answer of your own. */
  const before: Record<string, (args: Row) => unknown> = {};
  const hook: { ask?: (system: string) => void } = {};
  const gmail = (m: Msg) => ({ messageId: m.id, threadId: m.t, messageTimestamp: m.at, labelIds: m.labels ?? ["INBOX"], sender: m.from ?? "Bo <bo@acme.test>", to: "Ana <ana@x.test>", subject: "S", messageText: m.text ?? "Can you help?", payload: { headers: m.replyTo ? [{ name: "Reply-To", value: m.replyTo }] : [] } });
  const outlook = (m: Msg) => ({ id: m.id, conversationId: m.t, receivedDateTime: m.at, isDraft: m.labels?.includes("DRAFT") ?? false, from: { emailAddress: { name: "", address: m.labels?.includes("DRAFT") ? "ana@x.test" : "bo@acme.test" } }, toRecipients: [{ emailAddress: { address: m.labels?.includes("DRAFT") ? "bo@acme.test" : "ana@x.test" } }], body: { contentType: "html", content: m.text ?? "<p>Can you help?</p>" }, categories: [] });
  const page = (all: Msg[], size: number, token: unknown) => {
    const from = Number(token ?? 0);
    return { some: all.slice(from, from + size), next: all.length > from + size ? String(from + size) : "" };
  };
  const newest = (list: Msg[]) => [...list].sort((a, b) => b.at.localeCompare(a.at));
  const acts: Record<string, (a: Row) => unknown> = {
    GMAIL_FETCH_EMAILS: (a) => {
      const q = String(a.query);
      const inTrash = (m: Msg) => m.labels?.some((l) => l === "TRASH" || l === "SPAM") ?? false;
      const after = Number(/after:(\d+)/.exec(q)?.[1] ?? 0) * 1000;
      const until = Number(/before:(\d+)/.exec(q)?.[1] ?? 1e12) * 1000;
      const all = newest(mail.filter((m) => !m.labels?.includes("DRAFT") && inTrash(m) === q.includes("in:trash") && Date.parse(m.at) >= after && Date.parse(m.at) < until));
      const p = page(all, Number(a.max_results), a.page_token);
      return { messages: p.some.map((m) => (a.ids_only ? { messageId: m.id, threadId: m.t } : gmail(m))), nextPageToken: p.next };
    },
    GMAIL_FETCH_MESSAGE_BY_THREAD_ID: (a) => ({ messages: mail.filter((m) => m.t === a.thread_id).map(gmail) }),
    GMAIL_CREATE_EMAIL_DRAFT: (a) => {
      mail.push({ id: `dm${++n}`, t: String(a.thread_id), at: new Date(now).toISOString(), labels: ["DRAFT"], from: "Ana <ana@x.test>", text: `<div>${a.body}</div>` });
      return { id: `r-${n}` };
    },
    GMAIL_UPDATE_DRAFT: (a) => {
      const d = mail.find((m) => m.labels?.includes("DRAFT") && m.t === a.thread_id)!;
      Object.assign(d, { id: `dm${++n}`, text: `<div>${a.body}</div>` });
      return { id: a.draft_id };
    },
    GMAIL_CREATE_LABEL: () => ({ id: "L_new" }),
    OUTLOOK_LIST_MESSAGES: (a) => {
      const conv = /conversationId eq '(.+)'/.exec(String(a.filter ?? ""))?.[1];
      const all = newest(mail.filter((m) => (conv ? m.t === conv : (m.folder ?? "inbox") === a.folder && m.at >= String(a.received_date_time_ge ?? "") && (!a.received_date_time_le || m.at <= String(a.received_date_time_le)))));
      const p = page(all, Number(a.top), a.page_token);
      return { value: p.some.map(outlook), next_page_token: p.next };
    },
    OUTLOOK_CREATE_DRAFT_REPLY: (a) => {
      const t = mail.find((m) => m.id === a.message_id)!.t;
      mail.push({ id: `od${++n}`, t, at: new Date(now).toISOString(), labels: ["DRAFT"], folder: "drafts", text: `<div>${a.comment}</div><hr><div>From: Bo<br>Sent: Monday<br>To: Ana<br>Subject: S</div><div>Can you help?</div>` });
      return {};
    },
  };
  const deps: MailDeps = {
    run: async (slug, args) => {
      ran.push({ slug, args });
      return (await before[slug]?.(args)) ?? acts[slug]?.(args) ?? {};
    },
    known: async (threads) => new Map(threads.flatMap((t) => (rows.has(t) ? [[t, rows.get(t) as never]] : []))),
    save: async (t) => void rows.set(t.external_id, { ...rows.get(t.external_id), ...t, draft: null, draft_state: "none", tries: 0 }),
    saveDraft: async (t, d) => void rows.set(t, { ...rows.get(t), retry_draft: false, ...d }),
    note: async (t, p) => void rows.set(t, { ...rows.get(t), ...p }),
    due: async () => [...rows.values()].filter((r) => (r.retry_label || r.retry_draft) && Number(r.tries) < MAX_TRIES) as never,
    left: async (t) => (rows.get(t) ?? null) as never,
    drop: async (ts) => ts.forEach((t) => rows.delete(t)),
    saveLabels: async () => {},
    saveVoice: async () => {},
    ask: async (r) => {
      hook.ask?.(r.system);
      const sorting = r.system.startsWith("You sort");
      const text = sorting ? JSON.stringify({ emails: (JSON.parse(r.user) as { n: number; direction: string }[]).map((e) => ({ n: e.n, label: e.direction === "sent" ? "waiting" : "reply", summary: "x" })) }) : JSON.stringify({ body: `Hi Bo, answer ${++n}` });
      return { text, stopReason: "end_turn", model: r.model, usage: { input_tokens: 1, output_tokens: 1 } };
    },
    about: async () => ({ writer: "Ana", business: "Bakery", knowledge: "" }),
    now: () => now,
    log: () => {},
  };
  return {
    box, rows, ran, before, hook, deps, mail,
    ago: (min: number) => new Date(now - min * MIN).toISOString(),
    wait: (min: number) => void (now += min * MIN),
    /** One read, saved the way src/lib/mailServer.ts saves it. */
    read: async () => {
      const out = await syncMailbox(box, deps);
      Object.assign(box, { synced_to: out.syncedTo, gap_from: out.gap?.from ?? null, gap_to: out.gap?.to ?? null, trash_checked_at: out.trashCheckedAt });
      return out;
    },
    count: (slug: string) => ran.filter((r) => r.slug === slug).length,
  };
}
const before = (min: number) => new Date(START - min * MIN).toISOString();
const many = (n: number, every: number, o: Partial<Msg> = {}) => Array.from({ length: n }, (_, i) => ({ id: `m${i}`, t: `t${i}`, at: before(i * every + 1), ...o }));

// ─────────────── nothing is missed ───────────────

const DAY = 24 * 60;
test("after a week signed out, the mail that came in meanwhile is sorted, and only new mail gets a draft", async () => {
  const w = world([{ id: "old", t: "old", at: before(6 * DAY) }, { id: "new", t: "new", at: before(DAY) }], { box: { synced_to: before(7 * DAY) } });
  await w.read();
  assert.deepEqual([...w.rows.keys()].sort(), ["new", "old"]);
  assert.deepEqual([w.rows.get("old")!.draft_state, w.rows.get("old")!.retry_draft, w.rows.get("new")!.draft_state], ["none", false, "ready"]);
});

test("replies that don't fit in one read are written by the next ones, up to a limit", async () => {
  const w = world(many(DRAFTS_QUEUED + 4, 1));
  const ready = () => [...w.rows.values()].filter((r) => r.draft_state === "ready").length;
  await w.read();
  assert.equal(ready(), DRAFTS_PER_SYNC);
  for (let i = 0; i < 6; i++) {
    w.wait(5);
    await w.read();
  }
  assert.equal(ready(), DRAFTS_QUEUED);
  assert.equal(w.count("GMAIL_CREATE_EMAIL_DRAFT"), DRAFTS_QUEUED, "each thread gets one draft");
});

test("a reply still in line isn't written once the person has answered", async () => {
  const w = world(many(DRAFTS_PER_SYNC + 1, 1));
  await w.read();
  const last = `t${DRAFTS_PER_SYNC}`;
  assert.equal(w.rows.get(last)!.retry_draft, true);
  w.wait(5);
  w.mail.push({ id: "mine", t: last, at: w.ago(1), labels: ["SENT"], from: "Ana <ana@x.test>" });
  await w.read();
  assert.deepEqual([w.rows.get(last)!.label, w.rows.get(last)!.draft_state], ["waiting", "none"]);
});

test("a read that stops halfway keeps the email it sorted, and the next one does the rest", async () => {
  const w = world(many(50, 1), { box: { drafts: false } });
  let asked = 0;
  w.hook.ask = () => {
    if (++asked === 2) throw new MailPause("No credits.");
  };
  await assert.rejects(w.read(), MailPause);
  assert.equal(w.rows.size, 20);
  w.hook.ask = undefined;
  await w.read();
  assert.equal(w.rows.size, 50);
  assert.equal(w.count("GMAIL_MODIFY_THREAD_LABELS"), 50, "no email is labeled twice");
});

for (const app of ["gmail", "outlook"] as const) {
  test(`${app}: more mail than one read takes is finished over the next reads`, async () => {
    const w = world(many(400, 8), { app, box: { drafts: false, organize: false } });
    await w.read();
    assert.equal(w.rows.size, 150);
    assert.ok(w.box.gap_to, "what's left is remembered");
    for (let i = 0; i < 4; i++) {
      w.wait(5);
      w.mail.push({ id: `new${i}`, t: `new${i}`, at: w.ago(1) });
      await w.read();
    }
    assert.equal(w.rows.size, 404);
    assert.equal(w.box.gap_to, null);
  });
}

test("a second flood before the first is finished loses nothing", async () => {
  const w = world(many(300, 10), { box: { drafts: false, organize: false } });
  await w.read();
  w.wait(5);
  for (let i = 0; i < 200; i++) w.mail.push({ id: `f${i}`, t: `f${i}`, at: new Date(START + i * 1000).toISOString() });
  for (let i = 0; i < 6; i++) {
    await w.read();
    w.wait(5);
  }
  assert.equal(w.rows.size, 500);
});

test("Gmail: a message Composio left out of its answer is fetched on its own", async () => {
  const w = world([{ id: "m1", t: "t1", at: before(60) }, { id: "m2", t: "t2", at: before(50) }], { box: { drafts: false } });
  w.before.GMAIL_FETCH_EMAILS = (a) => (a.ids_only ? undefined : { messages: [] });
  await w.read();
  assert.deepEqual([...w.rows.keys()].sort(), ["t1", "t2"]);
});

test("Gmail: when the message left out can't be fetched because Gmail is busy, the read starts over later", async () => {
  const w = world([{ id: "m1", t: "t1", at: before(60) }], { box: { drafts: false } });
  w.before.GMAIL_FETCH_EMAILS = (a) => (a.ids_only ? undefined : { messages: [] });
  w.before.GMAIL_FETCH_MESSAGE_BY_THREAD_ID = () => Promise.reject(Object.assign(new Error("busy"), { status: 503 }));
  await assert.rejects(w.read(), /busy/);
  assert.equal(w.box.synced_to, null);
  // One that's gone for good doesn't hold up the inbox.
  w.before.GMAIL_FETCH_MESSAGE_BY_THREAD_ID = () => Promise.reject(new AppSetupError("Requested entity was not found."));
  await w.read();
  assert.ok(w.box.synced_to);
});

// ─────────────── Telos's own drafts ───────────────

for (const app of ["gmail", "outlook"] as const) {
  const update = app === "gmail" ? "GMAIL_UPDATE_DRAFT" : "OUTLOOK_UPDATE_EMAIL";
  test(`${app}: a follow-up rewrites the draft Telos left, and leaves one the person changed`, async () => {
    const w = world([{ id: "m1", t: "t", at: before(5) }], { app, box: { organize: false } });
    await w.read();
    const first = w.rows.get("t")!.draft;
    assert.equal(w.rows.get("t")!.draft_state, "ready");
    w.wait(20);
    w.mail.push({ id: "m2", t: "t", at: w.ago(1) });
    await w.read();
    assert.equal(w.rows.get("t")!.draft_state, "ready");
    assert.notEqual(w.rows.get("t")!.draft, first);
    const made = app === "gmail" ? "GMAIL_CREATE_EMAIL_DRAFT" : "OUTLOOK_CREATE_DRAFT_REPLY";
    assert.deepEqual([w.count(made), w.count(update)], [1, 1], "the same draft, and no second one");

    w.mail.find((m) => m.labels?.includes("DRAFT"))!.text = "<div>Hi Bo, my own words</div>";
    w.wait(20);
    w.mail.push({ id: "m3", t: "t", at: w.ago(1) });
    await w.read();
    assert.equal(w.rows.get("t")!.draft_state, "yours");
    assert.equal(w.count(update), 1);
  });
}

test("a draft the person starts on while Telos is writing is left alone", async () => {
  const w = world([{ id: "m1", t: "t", at: before(5) }], { box: { organize: false } });
  await w.read();
  w.wait(20);
  w.mail.push({ id: "m2", t: "t", at: w.ago(1) });
  w.hook.ask = (system) => {
    if (!system.startsWith("You sort")) w.mail.find((m) => m.labels?.includes("DRAFT"))!.text = "<div>Hi Bo, give me a</div>";
  };
  await w.read();
  assert.deepEqual([w.rows.get("t")!.draft_state, w.count("GMAIL_UPDATE_DRAFT")], ["yours", 0]);
});

// ─────────────── what failed is tried again ───────────────

test("a label that failed is put on by the next read, and only then", async () => {
  const w = world([{ id: "m1", t: "t", at: before(5) }], { box: { drafts: false } });
  w.before.GMAIL_MODIFY_THREAD_LABELS = () => Promise.reject(Object.assign(new Error("busy"), { status: 503 }));
  await w.read();
  delete w.before.GMAIL_MODIFY_THREAD_LABELS;
  for (let i = 0; i < 3; i++) {
    w.wait(5);
    await w.read();
  }
  assert.equal(w.count("GMAIL_MODIFY_THREAD_LABELS"), 2);
  assert.equal(w.rows.get("t")!.retry_label, false);
});

test("Outlook: a label tried again keeps the person's own categories", async () => {
  const w = world([{ id: "m1", t: "t", at: before(5) }], { app: "outlook", box: { drafts: false } });
  w.before.OUTLOOK_UPDATE_EMAIL = () => Promise.reject(new AppSetupError("No."));
  w.before.OUTLOOK_GET_MESSAGE = () => ({ categories: ["Mine"] });
  await w.read();
  delete w.before.OUTLOOK_UPDATE_EMAIL;
  w.wait(5);
  await w.read();
  assert.deepEqual(w.ran.filter((r) => r.slug === "OUTLOOK_UPDATE_EMAIL").at(-1)!.args.categories, ["Mine", "To reply"]);
});

test("a label that never got on isn't the one taken off later", async () => {
  const w = world([{ id: "m1", t: "t", at: before(5) }], { box: { drafts: false } });
  await w.read();
  w.before.GMAIL_MODIFY_THREAD_LABELS = () => Promise.reject(new AppSetupError("No."));
  w.wait(20);
  w.mail.push({ id: "m2", t: "t", at: w.ago(1), labels: ["SENT"] });
  await w.read();
  delete w.before.GMAIL_MODIFY_THREAD_LABELS;
  w.wait(5);
  await w.read();
  assert.deepEqual(w.ran.filter((r) => r.slug === "GMAIL_MODIFY_THREAD_LABELS").at(-1)!.args, { user_id: "me", thread_id: "t", add_label_ids: ["L_waiting"], remove_label_ids: ["L_reply"] });
});

test("credits that ran out before a draft: it's written once there are some again", async () => {
  const w = world([{ id: "m1", t: "t", at: before(5) }]);
  w.hook.ask = (system) => {
    if (!system.startsWith("You sort")) throw new MailPause("No credits.");
  };
  await assert.rejects(w.read(), MailPause);
  delete w.hook.ask;
  w.wait(60);
  await w.read();
  assert.equal(w.rows.get("t")!.draft_state, "ready");
});

test("what keeps failing is given up after a few tries", async () => {
  const w = world([{ id: "m1", t: "t", at: before(5) }]);
  w.before.GMAIL_CREATE_EMAIL_DRAFT = () => Promise.reject(new AppSetupError("No."));
  for (let i = 0; i < 10; i++) {
    await w.read();
    w.wait(5);
  }
  assert.equal(w.count("GMAIL_CREATE_EMAIL_DRAFT"), MAX_TRIES + 1);
  assert.equal(w.rows.get("t")!.draft_state, "failed");
});

// ─────────────── website forms ───────────────

test("a lead from a website form gets a draft to the person who filled it in; a robot gets none and costs no draft call", async () => {
  const w = world([{ id: "m1", t: "lead", at: before(5), from: "Web form <noreply@forms.test>", replyTo: "Cy <cy@buyer.test>" }, { id: "m2", t: "robot", at: before(6), from: "noreply@bank.test" }]);
  let drafts = 0;
  w.hook.ask = (system) => void (drafts += system.startsWith("You write") ? 1 : 0);
  await w.read();
  assert.equal(w.rows.get("lead")!.draft_state, "ready");
  assert.equal(w.ran.find((r) => r.slug === "GMAIL_CREATE_EMAIL_DRAFT")!.args.recipient_email, "cy@buyer.test");
  assert.deepEqual([w.rows.get("robot")!.draft_state, drafts], ["none", 1]);
  assert.match(SORT_SYSTEM, /website form/);
});

// ─────────────── deleted email ───────────────

test("an email moved to the trash leaves the list within the hour, and an archived one stays", async () => {
  for (const app of ["gmail", "outlook"] as const) {
    const w = world([{ id: "m1", t: "trashed", at: before(5) }, { id: "m2", t: "kept", at: before(6) }], { app, box: { drafts: false, organize: false } });
    await w.read();
    // Outlook gives a message another id when it moves.
    Object.assign(w.mail[0], { labels: ["TRASH"], folder: "deleteditems", ...(app === "outlook" ? { id: "moved" } : {}) });
    Object.assign(w.mail[1], { labels: [], folder: "archive" });
    w.wait(5);
    await w.read();
    assert.equal(w.rows.size, 2, "looked for once an hour");
    w.wait(60);
    await w.read();
    assert.deepEqual([...w.rows.keys()], ["kept"], app);
  }
});

// ─────────────── signed out ───────────────

test("only a lost sign-in asks to connect again", async () => {
  const says = async (error: string) => needsReconnect(await runTool({ toolkit: "gmail", account: "a", user: "u" }, "GMAIL_MODIFY_THREAD_LABELS", {}, { env: { COMPOSIO_API_KEY: "test" }, tries: 1, fetcher: (async () => Response.json({ successful: false, error })) as typeof fetch }).catch((e: unknown) => e));
  for (const lost of ["Token has been expired or revoked.", "invalid_grant", "Invalid token", "token_revoked", "account_inactive", "Access token has expired or is not yet valid.", "InvalidAuthenticationToken", "Request had invalid authentication credentials.", "Connected account is in EXPIRED state", "Please reconnect your account"]) assert.equal(await says(lost), true, lost);
  for (const fine of ["The message was deleted", "This label is disabled", "Invalid pageToken", "Invalid token: page_token", "The page token has expired", "Sync token is expired", "The item was deleted", "pre-authorized amounts aren't allowed"]) assert.equal(await says(fine), false, fine);
});

test("writeDraft by hand over Telos's own untouched draft writes it again", async () => {
  const w = world([{ id: "m1", t: "t", at: before(5) }]);
  await w.read();
  assert.equal((await writeDraft(w.box, "t", w.deps)).state, "ready");
  assert.equal(w.count("GMAIL_CREATE_EMAIL_DRAFT"), 1);
});
