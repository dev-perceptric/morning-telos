// The client's Space in the side panel (src/space.js), and that reading an email's people stays on a click.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { emailUrl, spaceFacts } from "../src/space.js";

test("emailUrl: opening a reply box is still the same email, another email isn't", () => {
  const a = "https://mail.google.com/mail/u/0/#inbox/abc";
  assert.equal(emailUrl(`${a}?compose=new`), a);
  assert.notEqual(emailUrl("https://mail.google.com/mail/u/0/#inbox/def"), a);
  assert.equal(emailUrl(undefined), "");
});

test("spaceFacts: the last meeting, the next step and the notes, when there are any", () => {
  assert.deepEqual(spaceFacts({ meeting: { at: "2026-12-24T12:00:00Z", text: "They want 40." }, lead: { name: "Bo", next: "Send the quote" }, space: { about: "Pays on Fridays." } }), [
    { label: "Met Dec 24", text: "They want 40." },
    { label: "Next step", text: "Send the quote" },
    { label: "Notes", text: "Pays on Fridays." },
  ]);
  assert.deepEqual(spaceFacts({ meeting: null, lead: { name: "Bo", next: "" } }), [{ label: "Lead", text: "Bo" }]);
  assert.deepEqual(spaceFacts({ meeting: null, lead: null, space: null }), []);
});

test("the timer never reads who an email is with: only the Show Space click does", () => {
  const js = readFileSync(new URL("../src/sidepanel.js", import.meta.url), "utf8");
  assert.equal(js.split("run(tab.id, readPeople").length, 2);
  assert.doesNotMatch(js.slice(js.indexOf("async function watchGmail"), js.indexOf("right-click items")), /readPeople|readEmail|loadSpace/);
});
