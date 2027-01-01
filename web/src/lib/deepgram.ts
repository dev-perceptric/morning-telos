// Speech to text for uploaded call recordings, with Deepgram. Needs DEEPGRAM_API_KEY.
// The audio streams straight through to Deepgram and is never stored by Morning Telos.
// Copied from Omniscient's src/lib/deepgram.ts. The network comes in as a dep, so tests never reach Deepgram.
import type { Line } from "./transcript.ts";

type Env = Record<string, string | undefined>;

export const deepgramKey = (env: Env = process.env) => env.DEEPGRAM_API_KEY?.trim() ?? "";
/** Recordings can be uploaded on this server. Without the key, the audio upload says it isn't set up yet. */
export const deepgramReady = (env: Env = process.env) => Boolean(deepgramKey(env));

export const DEEPGRAM_URL = "https://api.deepgram.com/v1/listen";
// mip_opt_out keeps customers' audio out of Deepgram's model training, as the privacy policy says (scripts/build_legal.py):
// https://developers.deepgram.com/docs/the-deepgram-model-improvement-partnership-program
const QUERY = { model: "nova-3", smart_format: "true", diarize: "true", utterances: "true", punctuate: "true", mip_opt_out: "true" };

type Utterance = { speaker?: number; transcript?: string; start?: number };

/** The recording as transcript lines, one per speaker turn ("Speaker 1", "Speaker 2"). */
export async function transcribe(audio: ReadableStream<Uint8Array>, contentType: string, o: { env?: Env; fetch?: typeof fetch } = {}): Promise<Line[]> {
  const net = o.fetch ?? fetch;
  const res = await net(`${DEEPGRAM_URL}?${new URLSearchParams(QUERY)}`, {
    method: "POST",
    headers: { Authorization: `Token ${deepgramKey(o.env)}`, "Content-Type": contentType || "audio/mpeg" },
    body: audio,
    // Needed to stream a request body in Node.
    duplex: "half",
  } as RequestInit & { duplex: "half" });
  const data = (await res.json().catch(() => ({}))) as { err_msg?: string; message?: string; results?: { utterances?: Utterance[] } };
  if (!res.ok) throw new Error(`Transcription failed: ${data.err_msg ?? data.message ?? res.status}`);
  return (data.results?.utterances ?? [])
    .filter((u) => typeof u.transcript === "string" && u.transcript.trim())
    .map((u) => ({ speaker: `Speaker ${(u.speaker ?? 0) + 1}`, text: String(u.transcript).trim(), at: u.start }));
}
