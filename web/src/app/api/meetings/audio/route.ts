import { deepgramReady, transcribe } from "@/lib/deepgram";
import { meetingNotesFor, noteRoom } from "@/lib/meetingServer";
import { audioNotes } from "@/lib/meetingRoutes";
import { MEETING_MESSAGES } from "@/lib/meetingNotes";
import { routeError } from "@/lib/routeError";
import { APP_HEADERS } from "@/lib/securityHeaders";
import { adminClient, roleGate } from "@/lib/serverAuth";

// The Meetings page's "Add notes" with a call recording (src/lib/meetingRoutes.ts). The audio streams to Deepgram and
// is never stored. Needs DEEPGRAM_API_KEY; without it the page says recordings aren't set up yet.
// POST ?workspaceId&title&date&guests with the recording as the body (editors and up).
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const reply = (out: { status: number; body: Record<string, unknown> }) => Response.json(out.body, { status: out.status, headers: { "Cache-Control": "no-store" } });

// src/proxy.ts skips this route so the whole recording arrives, so the app's headers are set here.
export async function POST(request: Request) {
  const res = await save(request);
  Object.entries(APP_HEADERS).forEach(([k, v]) => res.headers.set(k, v));
  return res;
}

async function save(request: Request) {
  const query = new URL(request.url).searchParams;
  const { gate } = roleGate(request, query.get("workspaceId"));
  const db = adminClient();
  if (!db) return reply({ status: 500, body: { error: "Add SUPABASE_SECRET_KEY to the server's settings." } });
  const length = Number(request.headers.get("content-length"));
  try {
    return reply(
      await audioNotes(
        { query, contentType: request.headers.get("content-type") ?? "", length: Number.isFinite(length) && length > 0 ? length : null, body: request.body },
        {
          gate,
          ready: deepgramReady(),
          room: (ws) => noteRoom(db, ws),
          transcribe: (audio, type) => transcribe(audio, type),
          notes: meetingNotesFor(db, (m) => console.error(`meeting-audio: ${m}`)),
        },
      ),
    );
  } catch (e) {
    return routeError(e, "meeting-audio", MEETING_MESSAGES.failed);
  }
}
