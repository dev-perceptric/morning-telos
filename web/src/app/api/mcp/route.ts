import { CORS, handleMcp } from "@/lib/mcp/server";

// Morning Telos's MCP server. Add https://chat.morningtelos.com/api/mcp to Claude, ChatGPT, Cursor or any MCP app as a
// custom connector. It signs in with OAuth on the /connect page. Copied from Omniscient's src/app/api/mcp/route.ts.
export const dynamic = "force-dynamic";
// ask_employee and run_routine wait for the team's answer, which can take a few minutes.
export const maxDuration = 300;

const NO_CONTENT = 204;
const NOT_ALLOWED = 405;

export const POST = handleMcp;

// No server-sent event stream: every reply comes back on the POST.
export function GET() {
  return new Response(null, { status: NOT_ALLOWED, headers: { ...CORS, Allow: "POST" } });
}

export function DELETE() {
  return new Response(null, { status: NOT_ALLOWED, headers: { ...CORS, Allow: "POST" } });
}

export function OPTIONS() {
  return new Response(null, { status: NO_CONTENT, headers: CORS });
}
