// Messaging the team in Slack: the words and formats, shared by the server (src/lib/slackInbound.ts,
// src/lib/slackServer.ts), the Settings screen (src/components/SlackTeam.tsx), the agent loop and tests. Safe in the
// browser. The tables are supabase/060_slack.sql and the Web API client is src/lib/slackApi.ts.
import { parseMarkdown, type Block, type Inline, type List } from "./markdown.ts";

/** Where a message was sent. A channel's answers are seen by everyone in it. */
export type SlackPlace = "dm" | "channel";

// ─────────────── what the person typed ───────────────

// Anything Slack puts in angle brackets: <@U123>, <#C123|general>, <!here>, <https://a.co|a>. Rejects "a < b".
const TAG = /<([@#!]?)([^<>|]+)(?:\|([^<>]*))?>/g;

/** A Slack message as plain words: our own mention goes, and other tags become what the person saw. */
export function slackWords(text: string, botUser: string): string {
  return text
    .replace(TAG, (_, mark: string, id: string, shown: string | undefined) => {
      if (mark === "@") return id === botUser ? "" : `@${shown || "someone"}`;
      if (mark === "#") return `#${shown || "channel"}`;
      if (mark === "!") return `@${shown?.replace(/^@/, "") || id}`;
      return shown && shown !== id ? `${shown} (${id})` : id;
    })
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&")
    .trim();
}

/** The code in "link <code>", what a member sends our bot to link their account. Null for any other message. */
export const linkCodeIn = (words: string) => /^link\s+([A-Za-z0-9_-]{16,64})$/i.exec(words)?.[1] ?? null;

// ─────────────── the answer ───────────────

/** Slack reads <...> as tags, so an answer could ping a whole channel with <!channel>. Escaped, it is only text. */
const safe = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

const inline = (parts: Inline[]): string =>
  parts
    .map((p) => {
      if (p.kind === "link") return p.href === p.text ? safe(p.href) : `<${safe(p.href).replaceAll("|", "%7C")}|${safe(p.text)}>`;
      if (p.kind === "bold" && p.text.trim()) return `*${safe(p.text)}*`;
      return safe(p.text);
    })
    .join("");
const list = (l: List, depth = 0): string[] =>
  l.items.flatMap((item, i) => [`${"    ".repeat(depth)}${l.kind === "ol" ? `${l.start + i}.` : "•"} ${inline(item.parts)}`, ...(item.sub ? list(item.sub, depth + 1) : [])]);
function block(b: Block): string {
  if (b.kind === "p") return b.lines.map(inline).join("\n");
  if (b.kind === "h") return `*${safe(b.parts.map((p) => p.text).join(""))}*`;
  if (b.kind === "ul" || b.kind === "ol") return list(b).join("\n");
  if (b.kind === "quote") return b.blocks.map(block).join("\n");
  if (b.kind === "code") return `\`\`\`${safe(b.text)}\`\`\``;
  if (b.kind === "table") return b.rows.map((r) => `• ${r.map(inline).join(", ")}`).join("\n");
  return "";
}

/** An answer in Markdown as Slack's own format. */
export const slackText = (markdown: string) =>
  parseMarkdown(markdown)
    .map(block)
    .filter((t) => t.trim())
    .join("\n\n");

/** The message that goes back: who answered, the answer, and a line about changes waiting for an OK. */
export function slackAnswer(a: { name: string; text: string; approvals: number; approvalsUrl: string }): string {
  const waits = a.approvals ? `\n\n<${a.approvalsUrl}|${a.approvals === 1 ? "1 change waits" : `${a.approvals} changes wait`} for your OK>` : "";
  return `*${a.name}*\n${slackText(a.text)}${waits}`;
}

// ─────────────── what the teammate is told ───────────────

const SHORT = "Answer in a few short, plain sentences. No tables or cards. For anything long, say the full answer is in the chat in the app.";
const SLACK_SAYS: Record<SlackPlace, string> = {
  dm: `The person messaged the team in Slack, and your answer goes back there. ${SHORT}`,
  channel: `The person asked the team in a Slack channel, and everyone in it can read your answer. ${SHORT} Here you only have the business's Knowledge. You can't see emails, clients, apps or saved memory, or change anything. If they need that, ask them to send you a direct message instead.`,
};

/** A Slack message's words for Claude, after a line that says where it came from. */
export const slackBlock = (text: string, place: SlackPlace) => `${SLACK_SAYS[place]}\n\n${text}`;

/** Where a stored chat message was sent in Slack (meta.slack), or null when it didn't come from Slack. */
export const slackPlace = (meta: Record<string, unknown> | null | undefined): SlackPlace | null => (meta?.slack === "dm" || meta?.slack === "channel" ? meta.slack : null);

/** The chat's title in the app when the first message has no words to name it by. */
export const SLACK_THREAD_TITLE = "Message from Slack";
/** Messages one member may send the team in an hour. More get a short note and no answer. */
export const SLACK_IN_PER_HOUR = 40;

// ─────────────── words ───────────────

/** What our bot says itself. */
export const BOT = {
  working: "On it...",
  linked: "You're connected. Message me here anytime, or mention me in a channel.",
  badCode: "That code expired or was already used. Get a new one in Morning Telos: Settings, Text your team.",
  connectFirst: "I don't know who you are yet. In Morning Telos, open Settings, then Text your team, and tap Link my Slack.",
  notMember: "You're no longer on this team in Morning Telos, or you can only view it. Ask the owner for editor access.",
  outsiders: "People from another company are in this conversation, so I don't answer here. Send me a direct message instead.",
  hello: "Hi! What do you need?",
  textOnly: "I can only read text for now. Please type your message.",
  tooMany: "You sent a lot of messages this hour. Wait a bit and try again.",
  failed: "Something went wrong and I couldn't answer. Please try again.",
} as const;

export const SLACK_MESSAGES = {
  intro: "Message your AI team where you already work.",
  add: "Add to Slack",
  adding: "Opening Slack...",
  connected: "Connected to",
  link: "Link my Slack",
  linkFirst: "Link your own account to message the team.",
  linkHint: "Copy this and send it to Morning Telos in Slack as a direct message. It works once, for 15 minutes.",
  waiting: "Waiting for your message...",
  copy: "Copy",
  copied: "Copied",
  open: "Open Slack",
  reconnect: "Reconnect",
  unlink: "Unlink my account",
  disconnect: "Disconnect Slack",
  disconnectAsk: "Disconnect Slack for everyone on the team? Nobody can message the AI team there after this.",
  disconnectYes: "Yes, disconnect",
  disconnecting: "Disconnecting...",
  keep: "Keep it",
  disconnected: "Slack is disconnected.",
  dmTitle: "Send a direct message",
  dmText: "Ask for anything you'd ask in the app. Changes still wait for your OK.",
  channelTitle: "Mention it in a channel",
  channelText: "Start with @Morning Telos, then just reply in the thread. Everyone there can read the answers, so they only come from your Knowledge.",
  notSetUp: "Slack is not set up yet. Check back soon.",
  notAllowed: "Only the owner and admins can connect or disconnect Slack.",
  notEditor: "Viewers can't message the team. Ask the owner for editor access.",
} as const;

/** What Settings says when Slack sends the person back, by the ?slack= word in the address. */
export const SLACK_BACK: Record<string, { ok: boolean; text: string }> = {
  ok: { ok: true, text: "Slack is connected. Say hi to your team there." },
  taken: { ok: false, text: "That Slack is already connected to another Morning Telos workspace. Disconnect it there first." },
  expired: { ok: false, text: "That took too long, or the page was opened in another browser. Tap Add to Slack again." },
  denied: { ok: false, text: "Slack wasn't connected, because the request was canceled." },
  org: { ok: false, text: "Pick one Slack workspace, not your whole organization, and try again." },
  failed: { ok: false, text: "Slack couldn't be connected. Try again in a minute." },
};
