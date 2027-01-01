// Shortening text never leaves half an emoji (src/lib/cutText.ts), everywhere text is cut: chat titles, texts, Telegram,
// Slack and email. Half an emoji isn't valid text, so the database and the AI both refuse the whole message.
import assert from "node:assert/strict";
import { test } from "node:test";
import { threadTitle } from "../src/lib/channelTurn.ts";
import { titleRequest } from "../src/lib/chatTitle.ts";
import { runJob } from "../src/lib/jobs.ts";
import { capText as capDoc } from "../src/lib/knowledge.ts";
import { capText as capPage } from "../src/lib/pageContext.ts";
import { gmailMails, readSorted } from "../src/lib/mail.ts";
import { routineThreadTitle } from "../src/lib/routines.ts";
import { smsAnswer, splitText, trimTo } from "../src/lib/sms.ts";
import { cleanSubject, emailThreadTitle, routingText } from "../src/lib/teamEmail.ts";
import { teamReplyEmail } from "../src/lib/teamEmailReply.ts";
import { splitMessage } from "../src/lib/telegramApi.ts";
import { threadTitle as chatTitle } from "../src/lib/teamStore.ts";

const whole = (s: string) => !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(s);
/** Text with an emoji that starts just before, at and after character n. */
const around = (n: number, fill = "a") => [-3, -2, -1, 0, 1].map((d) => `${fill.repeat(Math.max(0, n + d))}\u{1F600}${fill.repeat(40)}`);

const cases: [string, number, (s: string) => string | string[]][] = [
  ["a phone chat's title", 59, (s) => threadTitle(s, "f")],
  ["an app chat's title", 70, chatTitle],
  ["an email chat's title", 70, emailThreadTitle],
  ["a routine chat's title", 200 - "Routine: ".length, routineThreadTitle],
  ["a subject", 300, cleanSubject],
  ["the words that pick who answers", 8000, (s) => routingText("", s)],
  ["an email's first line in the inbox", 140, (s) => teamReplyEmail({ agent: "chief", text: s, subject: "Hi", approvals: [], threadUrl: "https://x.test", address: "a@x.test" }).html],
  ["a page's text", 300, (s) => capPage(s, 300)],
  ["a Knowledge doc", 300, (s) => capDoc(s, 300).text],
  ["a trimmed text", 97, (s) => trimTo(s, 100)],
  ["a text in parts", 67, (s) => splitText(s, 1)],
  ["a text's answer", 180, (s) => smsAnswer({ name: "Telos", text: s + s, chatUrl: "https://x.test/chat/1", approvals: 1, approvalsUrl: "https://x.test/approvals" })],
  ["a Telegram message in parts", 4096, (s) => splitMessage(s)],
  ["a naming request", 1197, (s) => JSON.stringify(titleRequest({ message: s + s, reply: s }).messages)],
  ["an inbox subject", 300, (s) => gmailMails({ messages: [{ messageId: "1", threadId: "2", messageTimestamp: "2026-12-01T00:00:00Z", sender: "a@b.co", to: "c@d.co", subject: s }] }, null)[0].subject],
  ["an inbox summary", 200, (s) => readSorted(JSON.stringify({ emails: [{ n: 1, label: "fyi", summary: s }] }), [{ mine: false }] as never)[0].summary],
];

for (const [name, at, cut] of cases) {
  test(`${name} never ends in half an emoji`, () => {
    // Every place near the limit, since some of them leave room for dots or a link.
    for (let n = Math.max(1, at - 90); n <= at + 3; n++) for (const s of around(n)) for (const part of [cut(s)].flat()) assert.ok(whole(part) && !/\\ud[89ab]/i.test(part), `${name} at ${n}`);
  });
}

test("parts put back together are the whole message, emoji included", () => {
  for (const s of around(4096)) assert.equal(splitMessage(s).join(""), s);
  for (const s of around(67)) assert.equal(splitText(s, 1).join(""), s);
});

test("a job's error is cut whole too, so its row can be saved", async () => {
  for (const s of around(1000)) {
    const out = await runJob({ id: 1, kind: "x", workspace_id: null, payload: {}, attempts: 1, max_attempts: 3 }, { x: async () => ({ status: "retry", error: s }) }, { now: () => new Date(0), alert: () => {} });
    assert.ok(whole(String(out.patch.last_error)));
  }
});
