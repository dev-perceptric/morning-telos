// The chat stream, replies, @ tagging and the quick action messages.
import assert from "node:assert/strict";
import test from "node:test";
import { chatBody, inlineParts, plainReply, readLines, splitBlanks } from "../src/chat.js";
import { domainOf, draftMessage, quickMessage, REWRITE, shownText } from "../src/quick.js";
import { AGENTS, insertMention, mentionMatches, mentionQuery, parseMentions } from "../src/team.js";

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

test("@ tagging works like the app", () => {
  assert.deepEqual(parseMentions("@midas and @Theseus, @nobody"), ["sales", "seo"]);
  // Old names from before the rename still work.
  assert.deepEqual(parseMentions("@hermes and @Artemis"), ["sales", "seo"]);
  assert.equal(mentionQuery("ask @art"), "art");
  assert.equal(mentionQuery("mail@x"), null);
  assert.deepEqual(mentionMatches("c"), ["forms", "email", "chief", "support", "web"]);
  assert.deepEqual(mentionMatches("sales"), ["sales"]);
  assert.equal(mentionMatches("").length, AGENTS.length);
  assert.deepEqual(insertMention("hi @mid", 7, "sales"), { text: "hi @Midas ", cursor: 10 });
});

test("quick actions tag the right teammate and name the page's domain", () => {
  const page = { url: "https://www.anasbakery.com/menu" };
  assert.equal(domainOf(page.url), "anasbakery.com");
  assert.equal(domainOf("nope"), "");
  assert.match(quickMessage("check", page), /^@Theseus .*domain_overview on anasbakery\.com/);
  assert.match(quickMessage("lead", page), /^@Midas .*CRM.*wait.*OK.*which app to connect/s);
  assert.match(quickMessage("summary", page), /^@Alexander /);
  assert.throws(() => quickMessage("other", page));
  assert.deepEqual(["check", "lead", "summary"].map((id) => parseMentions(quickMessage(id, page))[0]), ["seo", "sales", "chief"]);
  assert.match(draftMessage("Irene"), /^@Irene Draft a reply/);
  for (const id of ["check", "lead", "summary"]) assert.doesNotMatch(quickMessage(id, page), /[–—]/);
});

test("the chat shows a button's first sentence and what the person added, never the long instructions", () => {
  const page = { url: "https://www.anasbakery.com/menu" };
  assert.equal(shownText(draftMessage("Irene")), "@Irene Draft a reply to this email.");
  assert.equal(shownText(`${draftMessage("Midas")}\n\nKeep it short. Thanks`), "@Midas Draft a reply to this email.\n\nKeep it short. Thanks");
  assert.equal(shownText(quickMessage("lead", page)), "@Midas Save this as a lead.");
  assert.equal(shownText(quickMessage("check", page)), "@Theseus Check this site: anasbakery.com.");
  assert.equal(shownText(REWRITE), "Rewrite the selected text.");
  for (const own of ["Hi. How are you?", "@Irene Is this right? Thanks. Ana", "One line"]) assert.equal(shownText(own), own);
});

test("splitBlanks marks what the person still has to fill in", () => {
  assert.deepEqual(splitBlanks("It's [price] now."), [{ text: "It's ", blank: false }, { text: "[price]", blank: true }, { text: " now.", blank: false }]);
  assert.deepEqual(splitBlanks("No blanks [] here"), [{ text: "No blanks [] here", blank: false }]);
});
