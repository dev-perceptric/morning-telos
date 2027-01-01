import { workerState } from "@/lib/workerTick";

// GET /api/health: whether the app answers and its job worker still runs, for the watchdog (deploy/watchdog.sh).
// Public, so it says nothing else.
export const dynamic = "force-dynamic";

export function GET() {
  return Response.json({ worker: workerState() }, { headers: { "Cache-Control": "no-store" } });
}
