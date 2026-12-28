import { mailSettings } from "@/lib/email";
import { handleEmailHook } from "@/lib/emailHook";
import { appUrl } from "@/lib/emailKit";
import { supabaseUrl } from "@/lib/serverAuth";

// Supabase's Send Email hook: Supabase calls this for every account email, and Morning Telos designs it and sends it.
// Turn it on in Supabase: Authentication, Auth Hooks, Send Email, HTTPS, with this address and a
// generated secret. Put the same secret (v1,whsec_...) in SEND_EMAIL_HOOK_SECRET on the server.
export async function POST(request: Request) {
  const out = await handleEmailHook(
    { headers: request.headers, body: await request.text() },
    {
      secret: process.env.SEND_EMAIL_HOOK_SECRET,
      supabaseUrl: supabaseUrl(),
      appUrl: appUrl(),
      mail: mailSettings(process.env),
    },
  );
  return Response.json(out.body, { status: out.status, headers: { "Cache-Control": "no-store" } });
}
