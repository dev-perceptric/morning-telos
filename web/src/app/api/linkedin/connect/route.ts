import { rateLimiter } from "@/lib/chat";
import { ConnectError, connectLinkedIn, sameOrigin } from "@/lib/linkedin/connect";
import { requestCountry } from "@/lib/linkedin/proxyPool";
import { adminClient, appOrigin, roleGate } from "@/lib/serverAuth";

// POST { workspaceId, li_at, jsessionid, userAgent, timeZone }: connects the signed-in person's own LinkedIn from the
// paste form in Settings, LinkedIn (editors and up). The cookies are checked with one /me read through a static IP of
// the account's own, then sealed and saved (src/lib/linkedin/connect.ts). Cookie values are never logged or sent back.
// Ported from Omniscient's /api/linkedin/connect.
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const FORBIDDEN = 403;
const TOO_LARGE = 413;
const TOO_MANY = 429;
const SERVER_ERROR = 500;
const KB = 1024;
const BODY_MAX_KB = 16;
const BODY_MAX = BODY_MAX_KB * KB;
const TRIES = 10;
const TRIES_MINUTES = 10;
const MINUTE_MS = 60_000;
const OK = 200;
const NO_STORE = { "Cache-Control": "no-store" };

// 10 tries in 10 minutes per person: enough to fix a typo, too few to try many sessions.
const tries = rateLimiter(TRIES, TRIES_MINUTES * MINUTE_MS);

const json = (body: Record<string, unknown>, status = OK) => Response.json(body, { status, headers: NO_STORE });

async function readBody(request: Request): Promise<Record<string, unknown> | null> {
  const text = await request.text().catch(() => "");
  if (text.length > BODY_MAX) return null;
  try {
    const v = JSON.parse(text) as unknown;
    return v && typeof v === "object" ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export async function POST(request: Request) {
  if (!sameOrigin(request, appOrigin(request))) return json({ error: "Open this from Morning Telos." }, FORBIDDEN);
  const body = await readBody(request);
  if (!body) return json({ error: "That's too long. Paste only the cookie values." }, TOO_LARGE);
  const { gate } = roleGate(request, body.workspaceId);
  const who = await gate("editor");
  if (!who.ok) return json({ error: who.error }, who.status);
  if (tries(who.userId)) return json({ error: "Too many tries. Wait a few minutes and try again." }, TOO_MANY);
  const db = adminClient();
  if (!db) return json({ error: "Add SUPABASE_SECRET_KEY to the server's settings." }, SERVER_ERROR);
  try {
    const done = await connectLinkedIn(db, { ws: body.workspaceId as string, userId: who.userId, input: body, country: requestCountry(request.headers) });
    return json({ ok: true, ...done });
  } catch (e) {
    if (e instanceof ConnectError) return json({ error: e.message }, e.status);
    // Anything else could carry a value from the session: neither shown nor logged.
    console.error("LinkedIn connect failed");
    return json({ error: "Couldn't connect LinkedIn. Try again." }, SERVER_ERROR);
  }
}
