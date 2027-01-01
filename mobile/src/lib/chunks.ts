// The iPhone's Keychain (expo-secure-store) is made for small values, and a sign-in is a few thousand letters. It's
// saved there in pieces. Pure over a small get, set and remove, so tests check it.
export type Small = { get: (k: string) => Promise<string | null>; set: (k: string, v: string) => Promise<void>; remove: (k: string) => Promise<void> };

/** Two bytes a letter at most would still fit the 2048 bytes older iPhones allow. */
const PIECE = 1000;
const MAX_PIECES = 200;
// Keychain names may hold letters, digits, ".", "-" and "_" only.
const safe = (k: string) => k.replace(/[^A-Za-z0-9._-]/g, "_");

/**
 * A store for values of any length. There are two places for the pieces, and the head ("3", or "3b" for the second
 * place) says how many there are and where. A new value goes in the free place, then the head moves to it, then the old
 * pieces go. So a save that was cut off still reads as the value before it.
 */
export function inPieces(s: Small) {
  const head = async (k: string) => {
    const [, count, place] = /^(\d+)(b?)$/.exec((await s.get(k)) ?? "") ?? [];
    const n = Number(count);
    return n > 0 && n <= MAX_PIECES ? { n, place } : null;
  };
  const piece = (k: string, place: string, i: number) => `${k}.${place}${i}`;
  /** Removes the pieces of one place from number `from` on, last one first, so a cleanup that was cut off can go on. */
  const clear = async (k: string, place: string, from = 0) => {
    let end = from;
    while ((await s.get(piece(k, place, end))) !== null) end++;
    while (end > from) await s.remove(piece(k, place, --end));
  };
  const removeItem = async (key: string) => {
    const k = safe(key);
    await s.remove(k);
    await clear(k, "");
    await clear(k, "b");
  };
  return {
    getItem: async (key: string): Promise<string | null> => {
      const k = safe(key);
      const at = await head(k);
      if (!at) return null;
      const parts = await Promise.all(Array.from({ length: at.n }, (_, i) => s.get(piece(k, at.place, i))));
      return parts.every((p) => p !== null) ? parts.join("") : null;
    },
    setItem: async (key: string, value: string) => {
      const k = safe(key);
      const old = (await head(k))?.place;
      const place = old === "" ? "b" : "";
      const n = Math.ceil(value.length / PIECE);
      for (let i = 0; i < n; i++) await s.set(piece(k, place, i), value.slice(i * PIECE, (i + 1) * PIECE));
      await clear(k, place, n);
      await s.set(k, `${n}${place}`);
      await clear(k, place === "" ? "b" : "");
    },
    removeItem,
  };
}
