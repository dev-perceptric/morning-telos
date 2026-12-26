// The Gmail panel's pure parts (src/lib/gmailPanel.ts): blanks, the reply email, reading Gmail's messages and escaping.
import assert from "node:assert/strict";
import { test } from "node:test";
import { blankIn, messageCard, readEvent, replyEmail, threadMails, type PanelMail } from "../src/lib/gmailPanel.ts";

const L = { app: "https://app.test", panel: "https://app.test/api/gmail-panel" };
const mail = (o: Partial<PanelMail> = {}) => ({ fromEmail: "bo@acme.com", subject: "Cake", rfcId: "<a@x>", references: "", ...o }) as PanelMail;
const mime = (m: PanelMail, body = "Hi") => Buffer.from(replyEmail(m, body)!, "base64url").toString();

test("blankIn finds the first blank left to fill in", () => {
  assert.equal(blankIn("It's [price] on [day]."), "[price]");
  for (const t of ["It's $80.", "[]", "a [ b", ""]) assert.equal(blankIn(t), null, t);
});

test("replyEmail: a subject can't add headers, keeps one Re:, and other alphabets survive", () => {
  assert.doesNotMatch(mime(mail({ subject: "Hi\r\nBcc: eve@evil.test" })), /^Bcc:/m);
  assert.doesNotMatch(mime(mail({ rfcId: "<a@x>\r\nBcc: eve@evil.test" })), /^Bcc:/m);
  assert.match(mime(mail({ subject: "RE: Cake" })), /^Subject: RE: Cake\r$/m);
  const subject = "Bánh sinh nhật cho 40 người 🎂";
  const words = [...mime(mail({ subject })).matchAll(/=\?UTF-8\?B\?([^?]+)\?=/g)];
  assert.equal(words.map((w) => Buffer.from(w[1], "base64").toString()).join(""), `Re: ${subject}`);
  assert.ok(words.every((w) => w[0].length <= 75));
  assert.match(mime(mail({ references: "<z@x>" })), /^References: <z@x> <a@x>\r$/m);
  assert.equal(replyEmail(mail({ fromEmail: "not an address" }), "Hi"), null);
});

test("threadMails reads plain text first, HTML when that's all, other charsets, and never an attachment", () => {
  const part = (mimeType: string, data: Buffer | string, more = {}) => ({ mimeType, body: { data: Buffer.from(data as string).toString("base64url") }, ...more });
  const m = (payload: object) => ({ messages: [{ id: "m", threadId: "t", labelIds: [], internalDate: "1766743200000", payload: { headers: [{ name: "from", value: "Bo <bo@acme.com>" }], ...payload } }] });
  const text = (payload: object) => threadMails(m(payload), "ana@bakery.test")[0].text;
  assert.equal(text({ mimeType: "multipart/mixed", parts: [part("text/plain", "secret file", { filename: "a.txt" }), { mimeType: "multipart/alternative", parts: [part("text/html", "<p>Hi</p>"), part("text/plain", "Hello")] }] }), "Hello");
  assert.equal(text(part("text/html", "<p>Hi</p>")), "Hi");
  assert.equal(text(part("text/plain", Buffer.from([0x4f, 0x6c, 0xe9]), { headers: [{ name: "Content-Type", value: 'text/plain; charset="iso-8859-1"' }] })), "Olé");
  assert.deepEqual(threadMails(null, "a@b.c"), []);
});

test("readEvent: an unknown button only opens the card, and odd input is empty", () => {
  assert.equal(readEvent({ commonEventObject: { parameters: { do: "delete" } } }).act, "open");
  assert.deepEqual(readEvent(null), { act: "open", params: {}, forms: {}, messageId: "", gmailToken: "", userToken: "", userIdToken: "" });
});

test("a client without a Space gets a link to make one, and email text is escaped", () => {
  const card = JSON.stringify(messageCard(L, { person: { name: "<b>Bo</b>", email: "bo@acme.com" }, subject: "x", at: "2026-12-26T00:00:00Z", sorted: { label: "fyi", summary: '<a href="https://evil.test">Click</a>' }, reply: "none", view: null, canEdit: true }));
  assert.match(card, /Make a Space/);
  assert.match(card, /&lt;b&gt;Bo&lt;\/b&gt; doesn't have a Space yet/);
  assert.doesNotMatch(card, /<a href/);
});
