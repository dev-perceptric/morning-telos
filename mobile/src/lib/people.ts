// The words and colors that stand for people.
const first = (name: string) => name.trim().split(/[\s@]+/)[0] || "Someone";
export const firstName = (name: string, most = 9) => (first(name).length > most ? `${first(name).slice(0, most - 1)}…` : first(name));

/** Who is waiting, as the headline of the inbox. */
export function waitingLine(names: string[]): string {
  const who = [...new Set(names.map((n) => firstName(n, 14)))];
  if (!who.length) return "Nobody is waiting on you";
  if (who.length === 1) return `${who[0]} is waiting on you`;
  if (who.length === 2) return `${who[0]} and ${who[1]} are waiting on you`;
  if (who.length === 3) return `${who[0]}, ${who[1]} and ${who[2]} are waiting on you`;
  return `${who[0]}, ${who[1]} and ${who.length - 2} more are waiting on you`;
}

const TINTS = ["#f7c9b6", "#a9f2c0", "#f6dd8f", "#c9d8f7", "#e6d0f2"];
/** The same person always gets the same color. */
export const tintFor = (key: string) => TINTS[[...key].reduce((n, ch) => (n * 31 + ch.charCodeAt(0)) >>> 0, 7) % TINTS.length];
export const initials = (name: string) => name.trim().split(/[\s@._-]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("") || "?";
