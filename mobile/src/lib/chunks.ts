// The iPhone's Keychain (expo-secure-store) is made for small values, and a sign-in is a few thousand letters. It's
// saved there in pieces. Pure over a small get, set and remove, so tests check it.
export type Small = { get: (k: string) => Promise<string | null>; set: (k: string, v: string) => Promise<void>; remove: (k: string) => Promise<void> };

/** Two bytes a letter at most would still fit the 2048 bytes older iPhones allow. */
const PIECE = 1000;
const MAX_PIECES = 200;
// Keychain names may hold letters, digits, ".", "-" and "_" only.
const safe = (k: string) => k.replace(/[^A-Za-z0-9._-]/g, "_");

/** A store for values of any length. The count is saved last, so a save that was cut off reads as nothing. */
export function inPieces(s: Small) {
  const count = async (k: string) => {
    const n = Number(await s.get(k));
    return Number.isInteger(n) && n > 0 && n <= MAX_PIECES ? n : 0;
  };
  const removeItem = async (key: string) => {
    const k = safe(key);
    const n = await count(k);
    await s.remove(k);
    for (let i = 0; i < n; i++) await s.remove(`${k}.${i}`);
  };
  return {
    getItem: async (key: string): Promise<string | null> => {
      const k = safe(key);
      const n = await count(k);
      if (!n) return null;
      const parts = await Promise.all(Array.from({ length: n }, (_, i) => s.get(`${k}.${i}`)));
      return parts.every((p) => p !== null) ? parts.join("") : null;
    },
    setItem: async (key: string, value: string) => {
      await removeItem(key);
      const k = safe(key);
      const n = Math.ceil(value.length / PIECE);
      for (let i = 0; i < n; i++) await s.set(`${k}.${i}`, value.slice(i * PIECE, (i + 1) * PIECE));
      await s.set(k, String(n));
    },
    removeItem,
  };
}
