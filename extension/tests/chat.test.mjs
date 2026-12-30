// The chat stream, replies and the quick action messages.
import assert from "node:assert/strict";
import test from "node:test";
import { chatBody, inlineParts, plainReply, readLines, splitBlanks } from "../src/chat.js";
import { domainOf, DRAFT, quickMessage, REWRITE, shownText } from "../src/quick.js";

test("readLines splits whole NDJSON lines and keeps the rest", () => {
  const { events, rest } = readLines('{"type":"thread","id":"t"}\nbroken\n{"type":"done"}\n{"type":"mess');
  assert.deepEqual(events, [{ type: "thread", id: "t" }, { type: "done" }]);
  assert.equal(rest, '{"type":"mess');
});

test("replies show **bold** as bold and everything else as text", () => {
  assert.deepEqual(inlineParts("Hi **there** <b>x</b>"), [{ text: "Hi ", bold: false }, { text: "there", bold: true }, { text: " <b>x</b>", bold: false }]);
  assert.equal(plainReply("\n**Hi Sam,**\r\nThanks.\n"), "Hi Sam,\nThanks.");
});

test("chatBody sends the page and screenshot only when there is a page", () => {
  assert.deepEqual(chatBody({ workspaceId: "w", text: "hi", threadId: null, screenshot: "data:x" }), { workspaceId: "w", text: "hi", threadId: null });
  const page = { kind: "page", url: "https://a.com", title: "A", text: "words", selection: "", cut: true, extra: 1 };
  assert.deepEqual(chatBody({ workspaceId: "w", text: "hi", threadId: "t", page, screenshot: "data:image/jpeg;base64,AA" }), {
    workspaceId: "w",
    text: "hi",
    threadId: "t",
    page: { kind: "page", url: "https://a.com", title: "A", text: "words", selection: "" },
    screenshot: "data:image/jpeg;base64,AA",
  });
});

test("quick actions tag nobody and name the page's domain", () => {
  const page = { url: "https://www.anasbakery.com/menu" };
  assert.equal(domainOf(page.url), "anasbakery.com");
  assert.equal(domainOf("nope"), "");
  assert.match(quickMessage("check", page), /^Check this site: .*domain_overview on anasbakery\.com/);
  assert.match(quickMessage("lead", page), /^Save this as a lead.*CRM.*wait.*approval.*which app to connect/s);
  assert.match(quickMessage("summary", page), /^Summarize this page/);
  assert.throws(() => quickMessage("other", page));
  assert.match(DRAFT, /^Draft a reply/);
  for (const m of [DRAFT, ...["check", "lead", "summary"].map((id) => quickMessage(id, page))]) assert.doesNotMatch(m, /[–—@]/);
});

test("the chat shows a button's first sentence and what the person added, never the long instructions", () => {
  const page = { url: "https://www.anasbakery.com/menu" };
  assert.equal(shownText(DRAFT), "Draft a reply to this email.");
  assert.equal(shownText(`${DRAFT}\n\nKeep it short. Thanks`), "Draft a reply to this email.\n\nKeep it short. Thanks");
  // An older chat, from when the button tagged a teammate.
  assert.equal(shownText(`@Irene ${DRAFT}`), "@Irene Draft a reply to this email.");
  assert.equal(shownText(quickMessage("lead", page)), "Save this as a lead.");
  assert.equal(shownText(quickMessage("check", page)), "Check this site: anasbakery.com.");
  assert.equal(shownText(REWRITE), "Rewrite the selected text.");
  for (const own of ["Hi. How are you?", "@Irene Is this right? Thanks. Ana", "One line"]) assert.equal(shownText(own), own);
});

test("splitBlanks marks what the person still has to fill in", () => {
  assert.deepEqual(splitBlanks("It's [price] now."), [{ text: "It's ", blank: false }, { text: "[price]", blank: true }, { text: " now.", blank: false }]);
  assert.deepEqual(splitBlanks("No blanks [] here"), [{ text: "No blanks [] here", blank: false }]);
});
