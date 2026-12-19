import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import type { LoopClient } from "./agentLoop.ts";

// The Claude client for the AI team, made from ANTHROPIC_API_KEY (the "Morning Telos" key in console.anthropic.com).
// Null when the key isn't set, so the chat says the team is starting up instead of failing.
// The SDK retries busy (429) and server (5xx) errors twice on its own.

/** Retries for busy and server errors. */
const RETRIES = 2;
/** Ten minutes: long replies stream, so this only stops a call that hangs. */
const TIMEOUT_MS = 600_000;

let made: { key: string; client: Anthropic } | null = null;

export function teamClient(): LoopClient | null {
  const key = process.env.ANTHROPIC_API_KEY?.trim();
  if (!key) return null;
  if (made?.key !== key) made = { key, client: new Anthropic({ apiKey: key, maxRetries: RETRIES, timeout: TIMEOUT_MS }) };
  return made.client;
}

/** What the chat namer needs from the client: one plain, non-streaming call (src/lib/chatTitleServer.ts). */
export type TitleClient = { messages: { create: (params: Anthropic.MessageCreateParamsNonStreaming, options?: { signal?: AbortSignal; timeout?: number; maxRetries?: number }) => Promise<Anthropic.Message> } };

/** The same Claude client, for naming chats. Null when the key isn't set. */
export function titleClient(): TitleClient | null {
  return teamClient() ? made!.client : null;
}
