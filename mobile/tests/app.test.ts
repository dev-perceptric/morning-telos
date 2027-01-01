// What the phone does when the connection or the app is cut off at a bad moment. Nothing reaches the network.
import "./web.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { inPieces } from "../src/lib/chunks.ts";
import { dayOnPhone } from "../src/lib/clock.ts";
import { beforeSignOut, holder, leave } from "../src/lib/hold.ts";
import { inboxTitle } from "../src/lib/people.ts";
import { setUpOnce } from "../src/lib/setup.ts";

const { answered, Dropped, merge, putBack, readPage, readReply, withPart, PAGE } = await import("../src/lib/chat.ts");

// ─────────────── signing out ───────────────
const never = { set: () => 0, clear: () => {} };

test("signing out sends the held reply first, while the person can still send", async () => {
  const log: string[] = [];
  const outbox = holder<string>(async (j) => {
    await new Promise((r) => setTimeout(r, 5));
    log.push(j);
    return true;
  }, never);
  const off = beforeSignOut(outbox.flush);
  outbox.hold("reply");
  await leave(async () => void log.push("phone"), async () => void log.push("out"));
  assert.deepEqual(log, ["reply", "phone", "out"]);
  off();
});

test("a reply that doesn't go keeps the person signed in once; the next press signs out", async () => {
  const log: string[] = [];
  const outbox = holder<string>(async () => false, never);
  const off = beforeSignOut(outbox.flush);
  outbox.hold("reply");
  const go = () => leave(async () => { throw new Error("offline"); }, async () => void log.push("out"));
  await assert.rejects(go(), /didn't send/);
  assert.deepEqual(log, []);
  await go();
  assert.deepEqual(log, ["out"]);
  off();
});

test("signing out waits for a reply that is already on its way", async () => {
  const log: string[] = [];
  let arrive = (_: boolean) => {};
  const outbox = holder<string>(() => new Promise<boolean>((r) => (arrive = r)).then((ok) => (log.push("sent"), ok)), never);
  const off = beforeSignOut(outbox.flush);
  outbox.hold("reply");
  void outbox.flush();
  const gone = leave(async () => {}, async () => void log.push("out"));
  arrive(true);
  await gone;
  assert.deepEqual(log, ["sent", "out"]);
  off();
});

// ─────────────── setting up ───────────────
test("a workspace is made once, even when reading it back fails", async () => {
  const setUp = setUpOnce();
  let made = 0;
  let online = false;
  const press = () => setUp(async () => void made++, async () => (online ? made : null));
  await assert.rejects(press(), /couldn't load your workspace/);
  await assert.rejects(press(), /couldn't load your workspace/);
  online = true;
  await press();
  assert.equal(made, 1);
});

test("a workspace that was made but never answered for is found again; one that wasn't is made", async () => {
  const setUp = setUpOnce();
  let made = 0;
  await assert.rejects(setUp(async () => { made++; throw new Error("no answer"); }, async () => made), /no answer/);
  await setUp(async () => void made++, async () => made);
  assert.equal(made, 1);

  const again = setUpOnce();
  let there = 0;
  await assert.rejects(again(async () => { throw new Error("name too long"); }, async () => there), /name too long/);
  await again(async () => void there++, async () => there);
  assert.equal(there, 1);
});

// ─────────────── recordings ───────────────
test("an evening recording keeps the day on the phone", () => {
  const zone = process.env.TZ;
  process.env.TZ = "America/Phoenix";
  try {
    assert.equal(dayOnPhone("2027-01-06T02:30:00.000Z"), "2027-01-05");
    assert.equal(dayOnPhone("2027-01-05T18:00:00.000Z"), "2027-01-05");
  } finally {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  }
});

// ─────────────── the sign-in on the phone ───────────────
test("a save that is cut off anywhere keeps a whole sign-in, and the next save cleans up", async () => {
  const before = "a".repeat(3500), after = "b".repeat(2500);
  for (let stopAt = 0; ; stopAt++) {
    const m = new Map<string, string>();
    let left = Infinity;
    const write = (fn: () => void) => async () => {
      if (left-- <= 0) throw new Error("the app was closed");
      fn();
    };
    const store = inPieces({ get: async (k) => m.get(k) ?? null, set: (k, v) => write(() => m.set(k, v))(), remove: (k) => write(() => m.delete(k))() });
    await store.setItem("k", before);
    left = stopAt;
    const whole = await store.setItem("k", after).then(() => true, () => false);
    left = Infinity;
    const got = await store.getItem("k");
    assert.ok(got === before || got === after, `closed after ${stopAt} writes`);
    if (whole) assert.equal(got, after);
    await store.setItem("k", "short");
    assert.equal(await store.getItem("k"), "short");
    await store.removeItem("k");
    assert.equal(m.size, 0, `nothing is left behind after ${stopAt} writes`);
    if (whole) return;
  }
});

test("a sign-in saved by the version before this one still opens, and is replaced cleanly", async () => {
  const m = new Map([["k", "2"], ["k.0", "one "], ["k.1", "two"]]);
  const store = inPieces({ get: async (k) => m.get(k) ?? null, set: async (k, v) => void m.set(k, v), remove: async (k) => void m.delete(k) });
  assert.equal(await store.getItem("k"), "one two");
  await store.setItem("k", "new");
  assert.equal(await store.getItem("k"), "new");
  assert.equal(m.size, 2);
});

// ─────────────── the inbox headline ───────────────
test("an inbox that didn't load never says it's all caught up", () => {
  assert.equal(inboxTitle(0, false), "You're all caught up");
  assert.equal(inboxTitle(0, true), "We couldn't load your inbox");
  assert.equal(inboxTitle(2, true), "2 emails need a reply");
});

// ─────────────── chat ───────────────
const reader = (lines: unknown[], end: "close" | "break") => {
  const left = lines.map((l) => new TextEncoder().encode(`${JSON.stringify(l)}\n`));
  return {
    read: async (): Promise<{ value?: Uint8Array; done: boolean }> => {
      if (left.length) return { value: left.shift(), done: false };
      if (end === "break") throw new TypeError("network error");
      return { done: true };
    },
  };
};
const live = new AbortController().signal;

test("a reply that ends early or breaks says the connection dropped, after every line that came", async () => {
  for (const end of ["close", "break"] as const) {
    const got: string[] = [];
    await assert.rejects(readReply(reader([{ type: "thread", id: "t" }, { type: "delta", text: "Hi" }], end), (e) => got.push(e.type), live), (e) => e instanceof Dropped);
    assert.deepEqual(got, ["thread", "delta"]);
  }
  await readReply(reader([{ type: "done" }], "close"), () => {}, live);
  await readReply(reader([{ type: "done" }], "break"), () => {}, live);
});

test("Stop is not a dropped connection", async () => {
  const ctl = new AbortController();
  ctl.abort();
  await assert.rejects(readReply(reader([], "break"), () => {}, ctl.signal), (e) => !(e instanceof Dropped));
});

const me = (key: string) => ({ key, who: "me" as const, text: "Hi", cards: [] });
const telos = (key: string, more = {}) => ({ key, who: "telos" as const, text: "Hello", cards: [], ...more });

test("the part of a reply that came stays until the app has its own", () => {
  const part = telos("part");
  assert.deepEqual(withPart([telos("1"), me("2")], part), [telos("1"), me("2"), part]);
  assert.deepEqual(withPart([me("2"), telos("3", { stopped: true })], part), [me("2"), telos("3", { stopped: true })]);
  assert.deepEqual(withPart([me("2")], null), [me("2")]);
});

test("a question counts as answered only by a whole reply", () => {
  assert.equal(answered([me("1"), telos("2")]), true);
  assert.equal(answered([me("1"), telos("2"), { ...telos("3"), who: "note" }]), true);
  assert.equal(answered([telos("1"), me("2")]), false);
  assert.equal(answered([me("1"), telos("2", { stopped: true })]), false);
  assert.equal(answered([me("1"), telos("2", { bad: true })]), false);
  assert.equal(answered([]), false);
});

test("words that didn't go come back above what was typed since", () => {
  assert.equal(putBack("Call Bo", ""), "Call Bo");
  assert.equal(putBack("Call Bo", "and Ana"), "Call Bo\nand Ana");
});

/** The messages table as the app's database answers: at most 1,000 rows, whatever is asked for. */
function table(count: number) {
  const rows = Array.from({ length: count }, (_, i) => ({ id: i + 1, role: i % 2 ? "assistant" : "user", content: `m${i + 1}`, meta: null }));
  return {
    from: () => {
      let got = rows, most = 1000;
      const q = {
        select: () => q,
        eq: () => q,
        lt: (_: string, id: number) => ((got = got.filter((r) => r.id < id)), q),
        order: (_: string, o?: { ascending?: boolean }) => ((got = o?.ascending === false ? got.toReversed() : got), q),
        limit: (n: number) => ((most = Math.min(n, 1000)), q),
        then: (ok: (x: unknown) => unknown) => Promise.resolve({ data: got.slice(0, most), error: null }).then(ok),
      };
      return q;
    },
  } as never;
}

test("a chat of 1,200 messages opens on the newest, and Show earlier reaches the first", async () => {
  const db = table(1200);
  let chat = merge([], await readPage(db, "w", "t"), false);
  assert.equal(chat.items.at(-1)!.text, "m1200");
  assert.equal(chat.items.length, PAGE);
  let presses = 0;
  while (chat.more) {
    const page = await readPage(db, "w", "t", chat.items[0].key);
    chat = { items: [...page.items, ...chat.items], more: page.more };
    presses++;
  }
  assert.deepEqual(chat.items.map((x) => x.text), Array.from({ length: 1200 }, (_, i) => `m${i + 1}`));
  assert.ok(presses <= 1200 / PAGE);
});

test("reading the newest again keeps the earlier messages that are open, with no gap", async () => {
  const fresh = await readPage(table(300), "w", "t");
  const open = [telos("150"), telos("200"), telos("201"), me("me-1")];
  const chat = merge(open, fresh, false);
  assert.deepEqual([chat.items[0].key, chat.items[1].key, chat.items[2].key, chat.more], ["150", "200", "201", false]);
  assert.equal(chat.items.length, PAGE + 2);
  assert.deepEqual(merge([telos("5"), telos("6")], fresh, false), fresh, "too far back to join up");
});
