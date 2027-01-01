// What the side panel does when the connection, a load or a workspace change goes wrong. Nothing reaches the network.
import assert from "node:assert/strict";
import test from "node:test";
import { json, later, openPanel, stream } from "./panel.mjs";

const user = (content) => ({ role: "user", content, error: false, page: null, approvals: [] });
const telos = (content, more = {}) => ({ role: "assistant", content, error: false, page: null, approvals: [], ...more });
const offline = () => Promise.reject(new TypeError("offline"));
const ready = async (...args) => {
  const p = await openPanel(...args);
  await p.until(() => p.box() && !p.box().closest("[inert]"), "the message box");
  return p;
};
const sendWords = async (p, words) => {
  p.type(words);
  await p.until(() => !p.button("Send")?.disabled, "Send");
  p.press("Send");
};

test("a message that didn't go comes back to the box, with what was typed since", async () => {
  const wait = later();
  const p = await ready({ chat: () => wait.promise.then(offline) });
  await sendWords(p, "Call Bo about the cake");
  await p.until(() => p.sent().length === 1, "the send");
  p.type("and the bread");
  wait.done();
  await p.until(() => /Couldn't reach/.test(p.text()), "the error");
  assert.equal(p.box().value, "Call Bo about the cake\nand the bread");
  assert.equal(p.document.querySelector(".msg.me"), null, "it isn't shown as sent");
});

test("a message the app refused comes back to the box too", async () => {
  const p = await ready({ chat: () => json({ error: "That's a lot of messages this hour. Try again soon." }, 429) });
  await sendWords(p, "Hello");
  await p.until(() => /a lot of messages/.test(p.text()), "the error");
  assert.equal(p.box().value, "Hello");
});

test("the attached page comes back with the message", async () => {
  const p = await ready({ chat: offline }, { tab: { url: "https://bo.test/menu", title: "Bo's menu", text: "Cakes" } });
  p.press("More");
  [...p.document.querySelectorAll("#menu button")].find((b) => b.textContent.startsWith("Attach this page")).onclick();
  await p.until(() => /Page attached/.test(p.text()), "the page");
  await sendWords(p, "What's on here?");
  await p.until(() => /Couldn't reach/.test(p.text()), "the error");
  assert.equal(p.sent()[0].page.text, "Cakes");
  assert.match(p.text(), /Bo's menu.*Page attached/);
  assert.equal(p.box().value, "What's on here?");
});

for (const broken of [false, true])
  test(`a reply cut off by ${broken ? "a network error" : "an early close"} keeps its text, and Retry answers the same message`, async () => {
    const p = await ready({
      chat: () => stream([{ type: "thread", id: "t1" }, { type: "delta", agent: "chief", text: "Bo wants ", start: true }, { type: "delta", agent: "chief", text: "two cakes" }], { broken }),
      "extension/thread": () => json({ title: "", messages: [user("What does Bo want?")] }),
    });
    await sendWords(p, "What does Bo want?");
    await p.until(() => /connection dropped/i.test(p.text()), "the drop");
    assert.match(p.text(), /Bo wants two cakes/);
    assert.equal(p.box().value, "", "the app has the message, so it stays in the chat");

    p.routes.chat = () => stream([{ type: "thread", id: "t1" }, { type: "message", agent: "chief", text: "Two cakes and a pie." }, { type: "done" }]);
    p.press("Retry");
    await p.until(() => /Two cakes and a pie/.test(p.text()), "the new answer");
    assert.deepEqual([p.sent()[1].again, p.sent()[1].threadId], [true, "t1"]);
    assert.doesNotMatch(p.text(), /connection dropped|Bo wants two cakes/i);
    assert.equal(p.document.querySelectorAll(".msg.me").length, 1);
  });

test("a reply that was saved whole after the line dropped is shown, and nothing is asked twice", async () => {
  const saved = [user("What does Bo want?")];
  const p = await ready({ chat: () => stream([{ type: "thread", id: "t1" }]), "extension/thread": () => json({ title: "", messages: saved }) });
  await sendWords(p, "What does Bo want?");
  await p.until(() => /connection dropped/i.test(p.text()), "the drop");
  saved.push(telos("Bo wants"));
  saved.at(-1).stopped = true;
  saved.push(telos("Bo wants two cakes."));
  p.press("Retry");
  await p.until(() => /Bo wants two cakes\./.test(p.text()), "the saved answer");
  assert.equal(p.sent().length, 1);
  assert.doesNotMatch(p.text(), /connection dropped/i);
});

test("the workspace can't change while a reply is on its way", async () => {
  const wait = later();
  const p = await ready({ chat: () => wait.promise });
  await sendWords(p, "Hi");
  p.press("Settings");
  const pick = p.document.getElementById("ws");
  assert.equal(pick.disabled, true);
  pick.onchange({ target: { value: "w2" } });
  await p.until(() => p.sent().length === 1, "the send");
  wait.done(stream([{ type: "thread", id: "t1" }, { type: "message", agent: "chief", text: "Hello from the bakery" }, { type: "done" }]));
  await p.until(() => !p.document.getElementById("ws").disabled, "the menu");
  const { threads, workspaceId } = await globalThis.chrome.storage.local.get(["threads", "workspaceId"]);
  assert.deepEqual([threads, workspaceId], [{ w1: "t1" }, "w1"]);
});

test("changing workspace twice in a row never mixes two chats", async () => {
  const slow = later();
  const p = await ready({ "extension/thread": (_, url) => (url.includes("w2") ? slow.promise : json({ title: "", messages: [user("From the bakery")] })) }, { threads: { w1: "t1", w2: "t2" } });
  p.press("Settings");
  const pick = (value) => p.document.getElementById("ws").onchange({ target: { value } });
  pick("w2");
  pick("w1");
  slow.done(json({ title: "", messages: [user("From the shop")] }));
  await p.until(() => !p.document.getElementById("ws").disabled, "the menu");
  p.press("Chat");
  assert.match(p.text(), /From the shop/);
  assert.doesNotMatch(p.text(), /From the bakery/);
});

test("approvals that didn't load say so, with Try again, and never All caught up", async () => {
  const p = await ready({ "extension/approvals": () => json({ error: "We couldn't load approvals. Try again." }, 400) });
  p.press("Approvals");
  await p.until(() => /Couldn't load/.test(p.text()), "the message");
  assert.doesNotMatch(p.text(), /All caught up/);
  p.routes["extension/approvals"] = () => json({ count: 0, approvals: [] });
  p.press("Try again");
  await p.until(() => /All caught up/.test(p.text()), "the list");
});

test("a chat that didn't load says so and opens on Try again; one that's gone starts fresh", async () => {
  const p = await ready({ "extension/thread": () => json({ error: "We couldn't load that chat. Try again." }, 400) }, { threads: { w1: "t1" } });
  assert.match(p.text(), /Couldn't load/);
  p.routes["extension/thread"] = () => json({ title: "", messages: [user("An older question")] });
  p.press("Try again");
  await p.until(() => /An older question/.test(p.text()), "the chat");
  const gone = await ready({ "extension/thread": () => json({ error: "That chat was not found." }, 404) }, { threads: { w1: "t1" } });
  assert.match(gone.text(), /What can I take off your plate/);
});

test("opening with no connection says so, and never asks a signed-in person to sign in", async () => {
  let up = false;
  const p = await openPanel({}, { token: () => (up ? { token: "t", app: "https://chat.morningtelos.com" } : { error: "Couldn't reach Morning Telos. Check your connection and try again." }) });
  await p.until(() => p.button("Try again"), "Try again");
  assert.match(p.text(), /Couldn't load/);
  assert.equal(p.button("Sign in"), undefined);
  up = true;
  p.press("Try again");
  await p.until(() => p.box(), "the chat");
});
