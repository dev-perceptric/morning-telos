// Turn transcripts from Meet, Zoom or an upload into one plain format. Kept free of Supabase so it can be tested.
// Copied from Omniscient's src/lib/transcript.ts, with its loops as list steps.

export type Line = { speaker: string; text: string; at?: number }; // at: seconds from the start

const SECONDS_PER_MINUTE = 60;
const SECONDS_PER_HOUR = 3600;
/** The most text sent to the AI from one call. Keeps the start and the end, where decisions usually are. */
export const TRANSCRIPT_MAX_CHARS = 150_000;
const HALF = 2;
const CLOCK_DIGITS = 2;

// A clock time: "1:02:03", "02:03.500" or "00:00:05,120". Accepts "1:02:03"; rejects "1:2".
// https://regex101.com/?flavor=javascript&regex=%28%5Cd%7B1%2C2%7D%3A%29%3F%28%5Cd%7B1%2C2%7D%29%3A%28%5Cd%7B2%7D%29%28%5B.%2C%5D%5Cd%7B1%2C3%7D%29%3F&testString=1%3A02%3A03%0A1%3A2
const TIME = /(\d{1,2}:)?(\d{1,2}):(\d{2})([.,]\d{1,3})?/;

function seconds(stamp: string): number | undefined {
  const m = stamp.match(TIME);
  if (!m) return undefined;
  const hours = m[1] ? Number(m[1].slice(0, -1)) : 0;
  return hours * SECONDS_PER_HOUR + Number(m[2]) * SECONDS_PER_MINUTE + Number(m[3]);
}

// "Name: words". The name is short and has no sentence marks. Accepts "Ana Ruiz: Hi there"; rejects "Note. It: x".
// https://regex101.com/?flavor=javascript&regex=%5E%28%5B%5E%3A.%21%3F%5Cn%5D%7B1%2C60%7D%29%3A%5Cs%2B%28%5B%5Cs%5CS%5D%2B%29%24&testString=Ana%20Ruiz%3A%20Hi%20there%0ANote.%20It%3A%20x
const SPEAKER = /^([^:.!?\n]{1,60}):\s+([\s\S]+)$/;
// A link's scheme, which looks like a speaker. Accepts "https"; rejects "Ana".
// https://regex101.com/?flavor=javascript&regex=%5Ehttps%3F%24&testString=https
const SCHEME = /^https?$/i;

/** Split "Name: words" into a speaker and text. */
function speakerOf(text: string): Line {
  const m = text.match(SPEAKER);
  return m && !SCHEME.test(m[1].trim()) ? { speaker: m[1].trim(), text: m[2].trim() } : { speaker: "", text: text.trim() };
}

// A WebVTT file starts with "WEBVTT". Accepts "WEBVTT\n\n00:00.000 --> ..."; rejects "Notes".
// https://regex101.com/?flavor=javascript&regex=%5EWEBVTT&testString=WEBVTT
const VTT_START = /^WEBVTT/;
// An SRT cue: a number line, then a time range. Accepts "1\n00:00:01,000 --> "; rejects "1\nHello".
// https://regex101.com/?flavor=javascript&regex=%5E%5Cd%2B%5Cn%5Cd%7B1%2C2%7D%3A%5Cd%7B2%7D%3A%5Cd%7B2%7D%5B%2C.%5D%5Cd%7B1%2C3%7D%20--%3E%20&testString=1%0A00%3A00%3A01%2C000%20--%3E%2000%3A00%3A02%2C000
const SRT_CUE = /^\d+\n\d{1,2}:\d{2}:\d{2}[,.]\d{1,3} --> /m;
// Rows inside a cue that aren't words: the header, notes and cue numbers. Accepts "NOTE x" and "12"; rejects "Hi".
// https://regex101.com/?flavor=javascript&regex=%5EWEBVTT%7C%5ENOTE%5Cb%7C%5E%5Cd%2B%24&testString=NOTE%20x
const CUE_JUNK = /^WEBVTT|^NOTE\b|^\d+$/;
// A WebVTT voice tag, like <v Ana Ruiz>. Accepts "<v Ana>"; rejects "<b>".
// https://regex101.com/?flavor=javascript&regex=%3Cv%5Cs%2B%28%5B%5E%3E%5D%2B%29%3E&testString=%3Cv%20Ana%3EHi
const VOICE = /<v\s+([^>]+)>/g;
// Any other tag. Accepts "<i>"; rejects "a < b".
// https://regex101.com/?flavor=javascript&regex=%3C%5B%5E%3E%5D%2B%3E&testString=%3Ci%3Ehi%3C%2Fi%3E
const TAG = /<[^>]+>/g;
// A plain line with a time in front: "[00:12] Ana: Hi" or "1:02:03 Ana: Hi". Accepts "[0:12] Hi"; rejects "Hi 0:12".
// https://regex101.com/?flavor=javascript&regex=%5E%5C%5B%3F%28%28%5Cd%7B1%2C2%7D%3A%29%3F%5Cd%7B1%2C2%7D%3A%5Cd%7B2%7D%29%5C%5D%3F%5Cs%2B%28.%2A%29%24&testString=%5B0%3A12%5D%20Hi
const STAMPED = /^\[?((\d{1,2}:)?\d{1,2}:\d{2})\]?\s+(.*)$/;
// Two or more line breaks between cues. Accepts "\n\n"; rejects "\n".
// https://regex101.com/?flavor=javascript&regex=%5Cn%7B2%2C%7D&testString=a%0A%0Ab
const CUE_GAP = /\n{2,}/;
// A byte order mark at the start. Accepts "\uFEFFx"; rejects "x".
// https://regex101.com/?flavor=javascript&regex=%5E%5CuFEFF&testString=%EF%BB%BFx
const BOM = /^\uFEFF/;
// Carriage returns. Accepts "\r"; rejects "\n".
// https://regex101.com/?flavor=javascript&regex=%5Cr&testString=a%0D%0Ab
const CR = /\r/g;

/** One cue of a WebVTT or SRT file as a line, or null when it has no words. */
function cueLine(block: string): Line | null {
  const rows = block.split("\n").filter((r) => r.trim() && !CUE_JUNK.test(r.trim()));
  const timeRow = rows.findIndex((r) => r.includes("-->"));
  if (timeRow < 0) return null;
  const body = rows
    .slice(timeRow + 1)
    .join(" ")
    .replace(VOICE, "$1: ")
    .replace(TAG, "")
    .trim();
  return body ? { ...speakerOf(body), at: seconds(rows[timeRow].split("-->")[0]) } : null;
}

/** One row of plain text as a line, with its time when it starts with one. */
function plainLine(row: string): Line {
  const t = row.trim();
  const stamped = t.match(STAMPED);
  return stamped ? { ...speakerOf(stamped[3]), at: seconds(stamped[1]) } : speakerOf(t);
}

/** Read a WebVTT or SRT file, or plain text with "Name: words" lines. */
export function parseTranscript(content: string): Line[] {
  const text = content.replace(BOM, "").replace(CR, "");
  const cued = VTT_START.test(text) || SRT_CUE.test(text);
  const lines = cued
    ? text.split(CUE_GAP).map(cueLine).filter((l): l is Line => l !== null)
    : text
        .split("\n")
        .filter((r) => r.trim())
        .map(plainLine);
  return merge(lines);
}

/** Join back-to-back lines from the same speaker. */
export function merge(lines: Line[]): Line[] {
  return lines.reduce<Line[]>((out, l) => {
    const last = out[out.length - 1];
    if (last && last.speaker === l.speaker && l.speaker) last.text = `${last.text} ${l.text}`;
    else out.push({ ...l });
    return out;
  }, []);
}

const clock = (s: number) => `${Math.floor(s / SECONDS_PER_MINUTE)}:${String(Math.floor(s % SECONDS_PER_MINUTE)).padStart(CLOCK_DIGITS, "0")}`;

/** One block of text for the AI, cut to a safe size. Keeps the start and the end, where decisions usually are. */
export function transcriptText(lines: Line[], maxChars = TRANSCRIPT_MAX_CHARS): string {
  const text = lines.map((l) => `${l.at !== undefined ? `[${clock(l.at)}] ` : ""}${l.speaker ? `${l.speaker}: ` : ""}${l.text}`).join("\n");
  if (text.length <= maxChars) return text;
  const half = Math.floor(maxChars / HALF);
  return `${text.slice(0, half)}\n[... middle of the call left out ...]\n${text.slice(-half)}`;
}
