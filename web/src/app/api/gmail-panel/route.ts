import Anthropic from "@anthropic-ai/sdk";
import * as Sentry from "@sentry/nextjs";
import { GMAIL_PROJECT } from "@/lib/gmailPanel";
import { gmailPanel } from "@/lib/gmailPanelServer";
import { adminClient, appOrigin } from "@/lib/serverAuth";
import { askWith } from "@/lib/siteScanDb";

// The Morning Telos panel inside Gmail (src/lib/gmailPanelServer.ts). Google calls it, never a browser.
export const dynamic = "force-dynamic";
export const maxDuration = 30;

/** Google gives an add-on about 30 seconds to answer, so Claude gets less, and no second try. */
const CLAUDE_TIMEOUT_MS = 22_000;

function log(message: string) {
  console.error(message);
  Sentry.captureMessage(message, { level: "warning", tags: { area: "gmail-panel" } });
}

export async function POST(request: Request) {
  const db = adminClient();
  if (!db) return Response.json({ error: "Not found." }, { status: 404 });
  const app = appOrigin(request);
  const key = process.env.ANTHROPIC_API_KEY?.trim();
  const claude = key ? askWith(new Anthropic({ apiKey: key, maxRetries: 0, timeout: CLAUDE_TIMEOUT_MS })) : undefined;
  return gmailPanel(request, { db, project: GMAIL_PROJECT, links: { app, panel: `${app}/api/gmail-panel` }, staff: process.env.STAFF_EMAILS, log, claude });
}
