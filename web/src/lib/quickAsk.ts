// A fast, cheap question to Claude Haiku that isn't a reply to the person, like "is this Slack message meant for us?"
// (src/lib/slackListen.ts). Pure: the client comes in, so tests use a fake.
import type Anthropic from "@anthropic-ai/sdk";
import { MODELS } from "./models.ts";

export const QUICK_MODEL = MODELS.haiku;

/** The request, without streaming. */
export type QuickParams = Anthropic.Beta.MessageCreateParamsNonStreaming;
/** Sends it. The route wires in Claude (quickAsk); tests pass a fake. */
export type QuickAsk = (params: QuickParams, signal: AbortSignal) => Promise<Anthropic.Beta.BetaMessage>;

/** The call through Telos's Claude client: no retries, cut off at the timeout. */
export function quickAsk(client: { beta: { messages: { create: (p: QuickParams, o?: { signal?: AbortSignal; timeout?: number; maxRetries?: number }) => Promise<Anthropic.Beta.BetaMessage> } } }, timeout: number): QuickAsk {
  return (params, signal) => client.beta.messages.create(params, { signal, timeout, maxRetries: 0 });
}
