// Calls to the web app's own server routes as the signed-in person. Ported from web/src/components/nav.ts.
import { fetch } from "expo/fetch";
import type { ChatEvent } from "@web/agentLoop.ts";
import { readLines } from "@web/chat.ts";
import { plainError } from "@web/plainError.ts";
import { API } from "./env";
import { sb } from "./supabase";

const NO_ANSWER = "We couldn't reach the server. Check your connection and try again.";

/** An answer that never came. The server may still have done the work. */
export class NoAnswer extends Error {}

export const say = (e: unknown, fallback?: string) => plainError(e, fallback);

export async function authHeader(): Promise<Record<string, string>> {
  const token = (await sb.auth.getSession()).data.session?.access_token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export async function callApi<T = Record<string, unknown>>(path: string, body: Record<string, unknown>): Promise<T> {
  const headers = { "Content-Type": "application/json", ...(await authHeader()) };
  const res = await fetch(`${API}${path}`, { method: "POST", headers, body: JSON.stringify(body) }).catch(() => null);
  if (!res) throw new NoAnswer(NO_ANSWER);
  const out = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(plainError(out.error));
  return out;
}

/** POST /api/chat, calling onEvent for each line of the reply as it's written. */
export async function streamChat(body: Record<string, unknown>, onEvent: (e: ChatEvent) => void, signal: AbortSignal) {
  const headers = { "Content-Type": "application/json", ...(await authHeader()) };
  const res = await fetch(`${API}/api/chat`, { method: "POST", headers, body: JSON.stringify(body), signal }).catch((e) => {
    if (signal.aborted) throw e;
    return null;
  });
  if (!res) throw new NoAnswer(NO_ANSWER);
  if (!res.ok || !res.body) {
    const out = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(plainError(out.error));
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const { events, rest } = readLines(buffer);
    buffer = rest;
    events.forEach(onEvent);
  }
  readLines(`${buffer}\n`).events.forEach(onEvent);
}
