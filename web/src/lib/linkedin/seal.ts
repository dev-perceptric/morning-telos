import "server-only";
// The LinkedIn cookie jar, sealed for linkedin_sessions (043) with the app's keyring (src/lib/sealing.ts: SEALING_KEYS,
// SEALING_KEY_CURRENT). The additional data is "linkedin:<account id>", so a sealed jar only opens for its own account
// and can't be moved to another row. Omniscient seals with its own key; Morning Telos uses the shared keyring instead,
// so key rotation works the same as for brand keys.

import { envKeyring, openWith, sealWith } from "../sealing.ts";
import type { CookieJar } from "./cookies.ts";

type Env = Record<string, string | undefined>;

/** The additional data a jar is sealed with. */
export const jarAad = (accountId: string) => `linkedin:${accountId}`;

/** Whether sessions can be sealed on this server: SEALING_KEYS is set and well formed. */
export function sealReady(env: Env = process.env): boolean {
  try {
    envKeyring(env);
    return true;
  } catch {
    return false;
  }
}

export const sealSession = (jar: CookieJar, accountId: string, env: Env = process.env): string => sealWith(envKeyring(env), JSON.stringify(jar), jarAad(accountId));

export const unsealSession = (sealed: string, accountId: string, env: Env = process.env): CookieJar => JSON.parse(openWith(envKeyring(env), sealed, jarAad(accountId))) as CookieJar;
