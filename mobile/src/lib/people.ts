// The words and colors that stand for people.
const first = (name: string) => name.trim().split(/[\s@]+/)[0] || "Someone";
export const firstName = (name: string, most = 9) => (first(name).length > most ? `${first(name).slice(0, most - 1)}…` : first(name));

/** How many emails are waiting for an answer, as the headline of the inbox. */
export const waitingLine = (n: number) => (n === 0 ? "You're all caught up" : n === 1 ? "1 email needs a reply" : `${n} emails need a reply`);
/** The same, when the list couldn't be read: an empty one then says nothing about what's waiting. */
export const inboxTitle = (n: number, failed: boolean) => (failed && n === 0 ? "We couldn't load your inbox" : waitingLine(n));

const TINTS = ["#f7c9b6", "#a9f2c0", "#f6dd8f", "#c9d8f7", "#e6d0f2"];
/** The same person always gets the same color. */
export const tintFor = (key: string) => TINTS[[...key].reduce((n, ch) => (n * 31 + ch.charCodeAt(0)) >>> 0, 7) % TINTS.length];
export const initials = (name: string) => name.trim().split(/[\s@._-]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("") || "?";
