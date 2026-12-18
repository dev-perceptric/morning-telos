import { meetingNotesFor } from "@/lib/meetingServer";
import { uploadNotes } from "@/lib/meetingRoutes";
import { MEETING_MESSAGES } from "@/lib/meetingNotes";
import { routeError } from "@/lib/routeError";
import { adminClient, roleGate } from "@/lib/serverAuth";

// The Meetings page's "Add notes": a pasted transcript or a transcript file's text (src/lib/meetingRoutes.ts).
// POST { workspaceId, text, title?, date?, guests? } (editors and up).
export const dynamic = "force-dynamic";
export const maxDuration = 120;

const reply = (out: { status: number; body: Record<string, unknown> }) => Response.json(out.body, { status: out.status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const { gate } = roleGate(request, body.workspaceId);
  const db = adminClient();
  if (!db) return reply({ status: 500, body: { error: "Add SUPABASE_SECRET_KEY to the server's settings." } });
  try {
    return reply(await uploadNotes(body, { gate, notes: meetingNotesFor(db, (m) => console.error(`meeting-upload: ${m}`)) }));
  } catch (e) {
    return routeError(e, "meeting-upload", MEETING_MESSAGES.failed);
  }
}
