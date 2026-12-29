"use client";
// Keeps what a page shows, for the next time it opens (src/lib/kept.ts). Pair it with useState(() => recall(key)).
// The key must stay the same for as long as the page is open.
import { useEffect } from "react";
import { keep } from "@/lib/kept";

export function useKept(key: string, value: unknown): void {
  useEffect(() => keep(key, value), [key, value]);
}
