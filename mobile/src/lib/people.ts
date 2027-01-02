// The words and colors that stand for people.
const TINTS = ["#f7c9b6", "#a9f2c0", "#f6dd8f", "#c9d8f7", "#e6d0f2"];
/** The same person always gets the same color. */
export const tintFor = (key: string) => TINTS[[...key].reduce((n, ch) => (n * 31 + ch.charCodeAt(0)) >>> 0, 7) % TINTS.length];
export const initials = (name: string) => name.trim().split(/[\s@._-]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("") || "?";
