// Email for the Gmail panel (src/lib/mail.ts): reading Gmail into one shape, and what the AI is asked to write a reply.
import assert from "node:assert/strict";
import { test } from "node:test";
import { canReply, draftPrompt, draftSystem, gmailMails, newestByThread, personOf, readDraft, type Mail } from "../src/lib/mail.ts";

const NOW = Date.parse("2026-12-26T10:00:00Z");
const at = (min: number) => new Date(NOW - min * 60_000).toISOString();
const g = (o: Record<string, unknown>) => ({ messageId: "m1", threadId: "t1", sender: "Bo Diaz <Bo@Acme.com>", to: "Ana <ana@bakery.test>", subject: "Cake", messageText: "How much for 40 people?", messageTimestamp: at(5), labelIds: ["INBOX"], ...o });
const mail = (o: Partial<Mail> = {}): Mail => ({ ...gmailMails({ messages: [g({})] }, "ana@bakery.test")[0], ...o });

test("personOf: a name and address, a bare address, and the first of several", () => {
  assert.deepEqual(personOf('"Bo Diaz" <Bo@Acme.com>'), { name: "Bo Diaz", email: "bo@acme.com" });
  assert.deepEqual(personOf("bo@acme.com"), { name: "bo@acme.com", email: "bo@acme.com" });
  assert.deepEqual(personOf("Bo <bo@acme.com>, Al <al@acme.com>"), { name: "Bo", email: "bo@acme.com" });
  // Names with quotes, commas and brackets in them.
  assert.deepEqual(personOf('Bo "Bobby" Diaz <bo@acme.com>'), { name: 'Bo "Bobby" Diaz', email: "bo@acme.com" });
  assert.deepEqual(personOf('"Bo \\"Bobby\\" Diaz" <bo@acme.com>'), { name: 'Bo "Bobby" Diaz', email: "bo@acme.com" });
  assert.deepEqual(personOf('"Diaz, Bo" <bo@acme.com>, "Al" <al@acme.com>'), { name: "Diaz, Bo", email: "bo@acme.com" });
  assert.deepEqual(personOf('"Ana <ana@x.com>" <bo@acme.com>'), { name: "Ana <ana@x.com>", email: "bo@acme.com" }, "the address is the one outside the quotes");
  assert.deepEqual(personOf('Bo "Diaz <bo@acme.com>'), { name: 'Bo "Diaz', email: "bo@acme.com" });
  assert.deepEqual(personOf(undefined), { name: "", email: "" });
});

test("gmailMails: who wrote it from its labels, text from any field, and messages without an id or time left out", () => {
  const [a, b, c] = gmailMails(
    { messages: [g({}), g({ messageId: "m2", labelIds: ["SENT"], messageText: "", preview: { body: "Preview text" }, messageTimestamp: undefined, internalDate: String(NOW) }), g({ messageId: "m3", labelIds: ["DRAFT"], messageText: "<div>Hi<br>there</div>" }), g({ messageId: "" }), g({ messageTimestamp: "soon" })] },
    "ana@bakery.test",
  );
  assert.equal(a.fromEmail, "bo@acme.com");
  assert.equal(a.mine, false);
  assert.equal(a.url, "https://mail.google.com/mail/u/?authuser=ana%40bakery.test#all/t1");
  assert.deepEqual([b.mine, b.text, b.at], [true, "Preview text", new Date(NOW).toISOString()]);
  assert.deepEqual([c.draft, c.text], [true, "Hi\nthere"]);
  assert.equal(gmailMails({ messages: [g({}), g({ messageId: "" }), g({ messageTimestamp: "soon" })] }, null).length, 1);
  assert.deepEqual(gmailMails(null, null), []);
});

test("newestByThread skips drafts and keeps the newest message of each thread", () => {
  const top = newestByThread([mail({ id: "old", at: at(60) }), mail({ id: "new", at: at(10) }), mail({ id: "draft", at: at(1), draft: true }), mail({ id: "x", thread: "t2", at: at(5) })]);
  assert.deepEqual(top.map((m) => m.id), ["x", "new"]);
});

test("canReply: people yes, robots and my own emails no", () => {
  assert.equal(canReply(mail()), true);
  for (const fromEmail of ["no-reply@x.com", "noreply@x.com", "donotreply@x.com", "notifications@x.com", ""]) assert.equal(canReply(mail({ fromEmail })), false, fromEmail);
  assert.equal(canReply(mail({ mine: true })), false);
});

test("the draft prompt: my messages say me, drafts are left out, and a long thread keeps its newest", () => {
  const p = draftPrompt([mail({ id: "2", at: at(1), text: "Any news?" }), mail({ id: "1", at: at(9), mine: true, text: "Let me check." }), mail({ draft: true, text: "SECRET DRAFT" })], "2026-12-26");
  assert.ok(p.indexOf("Let me check.") < p.indexOf("Any news?"));
  assert.match(p, /"from":"me"/);
  assert.doesNotMatch(p, /SECRET DRAFT/);
  const long = draftPrompt(Array.from({ length: 8 }, (_, i) => mail({ id: String(i), at: at(100 - i), text: `${i} ${"word ".repeat(700)}` })), "2026-12-26");
  assert.ok(long.length < 13_000);
  assert.match(long, /"text":"7 word/);
  const sys = draftSystem({ writer: "Ana Lee", business: "Ana's Bakery", voice: "Signs off with Cheers.", knowledge: "Cakes from $60." });
  for (const has of ["Ana Lee", "Ana's Bakery", "Signs off with Cheers.", "Cakes from $60.", "[brackets]"]) assert.ok(sys.includes(has), has);
  assert.equal(readDraft("oops"), "");
});
