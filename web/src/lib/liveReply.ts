// The reply being written, as the chat screen follows the NDJSON stream (src/components/Chat.tsx): the text
// so far, the one quiet line ("Telos is thinking", "Telos is checking katalon.com") and the tools
// used. Pure, so the screen and the tests share it.

import type { ChatEvent } from "./agentLoop.ts";
import { AGENTS, LEAD, type AgentKey } from "./team.ts";

export type Live = {
  /** Who is answering now, or null before anyone is known. */
  answering: AgentKey | null;
  /** The text written so far, by `answering`. */
  text: string;
  /** The quiet line under the thread. Null while the text itself shows progress. */
  line: string | null;
  /** Tools used so far in this reply, for "Used: ...". */
  used: string[];
};

export const IDLE: Live = { answering: null, text: "", line: null, used: [] };

export const LIVE_WORDS = {
  answering: `${AGENTS[LEAD].god} is thinking`,
  jump: "Jump to latest",
  copy: "Copy",
  copied: "Copied",
  retry: "Retry",
  stop: "Stop",
  stopped: "Stopped",
  working: `${AGENTS[LEAD].god} is working`,
  earlier: "Show earlier",
  dropped: "The connection dropped. Your message is saved, so you can try again.",
  notSent: "The connection dropped. Check it and send your message again.",
  noAnswer: "No answer came back for your last message. You can try again.",
};

/** The state right after Send. */
export const started = (): Live => ({ ...IDLE, answering: LEAD, line: LIVE_WORDS.answering });

/** The next state after one event. A `message` event ends the reply: the screen keeps it as an answer. */
export function step(s: Live, e: ChatEvent): Live {
  switch (e.type) {
    case "status":
      // Between steps the last tool line stays, so the line doesn't flick back to "is thinking".
      if (s.answering === e.agent && (s.text || s.line)) return s;
      return { ...s, answering: e.agent, text: "", line: LIVE_WORDS.answering };
    case "delta": {
      const fresh = e.start || s.answering !== e.agent;
      return { ...s, answering: e.agent, text: fresh ? e.text : s.text + e.text, line: null };
    }
    case "tool":
      return { ...s, answering: e.agent, line: e.line ?? e.text, used: e.used && !s.used.includes(e.used) ? [...s.used, e.used] : s.used };
    case "message":
      return IDLE;
    default:
      return s;
  }
}
