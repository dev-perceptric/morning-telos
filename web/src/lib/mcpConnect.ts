// The consent page an AI app sends a person to (/connect?response_type=code&client_id=...): what it says, kept with
// the rules the server uses (src/lib/oauth.ts readAuthorize). Pure and free of server imports, so the screen and the
// tests share it.
import { readAuthorize, type AuthorizeRequest } from "./oauthCheck.ts";
import { can, type Role } from "./workspace.ts";

/** Where a pending connect waits while the person signs in (a sign-in with Google leaves the page). */
export const CONNECT_KEY = "mt.connect";
export const CONNECT_PATH = "/connect";

/** The query on /connect, when it is an AI app's sign-in link. Null for any other address. */
export function connectQuery(path: string, search: string): string | null {
  const p = path.endsWith("/") ? path.slice(0, -1) : path;
  if (p !== CONNECT_PATH) return null;
  return new URLSearchParams(search).has("client_id") ? search : null;
}

/** The app's request from a saved query. */
export const readConnect = (search: string): ReturnType<typeof readAuthorize> => readAuthorize(Object.fromEntries(new URLSearchParams(search)));
export type { AuthorizeRequest };

/** What the app can do as this person, in plain words, by their role in the picked workspace. */
export function connectCan(role: Role): string[] {
  const out = ["See your AI team, leads, meeting notes, routines and morning summary"];
  if (can(role, "chat")) out.push("Message your AI team for you, the same as you would in the chat", "Run your routines");
  if (can(role, "approve")) out.push("Approve or skip changes that wait for your OK, when you tell it to");
  return out;
}

/** The lines under the list: what it can never do, and how to remove it. */
export const CONNECT_WORDS = {
  title: (app: string) => `Connect ${app} to Morning Telos`,
  acts: (app: string, ws: string) => `${app} will act as you in ${ws}. It can:`,
  never: "Your team still sends, posts and changes nothing outside Morning Telos without an OK in Approvals.",
  remove: "You can remove it at any time in Settings, Connected apps.",
  back: (host: string) => `After you choose, you go back to ${host}.`,
  pick: "Which workspace?",
  noWorkspace: "Set up your business in Morning Telos first. Then connect again from the app.",
} as const;
