import * as Sentry from "@sentry/nextjs";
import { signedByClaritia, undelivered } from "@/lib/claritiaEvents";

// Claritia calls this when an email bounced, was marked as spam, or couldn't be sent. scripts/emails.sh sets it up there
// and puts its secret in CLARITIA_WEBHOOK_SECRET. The address stays in Claritia's Logs; only the id is logged here.
export async function POST(request: Request) {
  const body = await request.text();
  if (!signedByClaritia(request.headers.get("claritia-signature"), body, process.env.CLARITIA_WEBHOOK_SECRET)) return Response.json({ error: "Bad or missing signature." }, { status: 401 });
  let line: string | null;
  try {
    line = undelivered(JSON.parse(body));
  } catch {
    return Response.json({ error: "Bad body." }, { status: 400 });
  }
  if (line) {
    console.error(line);
    Sentry.captureMessage(line, { level: "warning", tags: { area: "email" } });
  }
  return Response.json({ ok: true });
}
