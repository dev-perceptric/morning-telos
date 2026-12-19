// Which Claude model each choice runs, in one place. The old app had the same four choices (app/lib/agents.js MODELS).
// Prices for these ids are in meter.ts (tests/meter.test.ts checks every id here has one).
// Model ids come from the claude-api skill's current model table: exact ids, never date suffixes.

export const MODEL_CHOICES = ["auto", "opus", "sonnet", "haiku"] as const;
export type ModelChoice = (typeof MODEL_CHOICES)[number];
export const isModelChoice = (m: unknown): m is ModelChoice => typeof m === "string" && (MODEL_CHOICES as readonly string[]).includes(m);

export const MODELS: Record<ModelChoice, string> = {
  // The team's default and what routines run: the current Sonnet. Fast, and about half the cost of Opus per token.
  auto: "claude-sonnet-5-5",
  opus: "claude-opus-5-5",
  sonnet: "claude-sonnet-5-5",
  haiku: "claude-haiku-5-5",
};

/**
 * Models that take the server-side refusal fallback (`fallbacks: "default"` with the beta below). On a policy decline
 * the API runs the same request on a fallback model inside the same call. Claude Haiku 5.5 has no server-side fallback.
 */
export const SERVER_FALLBACK = new Set(["claude-opus-5-5", "claude-sonnet-5-5"]);
export const FALLBACK_BETA = "server-side-fallback-2026-07-01";

/** Per reply. Replies stream now, so this is a cap on length, not a guard against timeouts. Chat answers are short. */
export const MAX_TOKENS = 16000;
/**
 * Effort for the team's turns: medium suits multistep tool use on Sonnet 5.5 (its levels were recalibrated, and its
 * default is high). Set on every call so a model change doesn't change it. Thinking is left on (adaptive): Sonnet 5.5
 * and Opus 5.5 answer `thinking: {type: "disabled"}` with a 400, and both 400 on a forced tool_choice too.
 */
export const EFFORT = "medium" as const;

/** The model a routine runs on, whatever the agent's setting: the same as auto. */
export const ROUTINE_MODEL: ModelChoice = "sonnet";

/** The model id to run: an explicit choice first, then the agent's setting, then auto. */
export function modelFor(choice: unknown, pref?: unknown): string {
  if (isModelChoice(choice) && choice !== "auto") return MODELS[choice];
  if (isModelChoice(pref)) return MODELS[pref];
  return MODELS.auto;
}
