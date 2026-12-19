import { OAUTH_CORS, resourceMetadata } from "@/lib/oauth";
import { appOrigin } from "@/lib/serverAuth";

// Tells MCP apps that /api/mcp takes OAuth tokens from Morning Telos (RFC 9728). Copied from Omniscient. Also served
// at /.well-known/oauth-protected-resource/api/mcp.
const NO_CONTENT = 204;

export function GET(request: Request) {
  return Response.json(resourceMetadata(appOrigin(request)), { headers: { ...OAUTH_CORS, "Cache-Control": "public, max-age=3600" } });
}

export function OPTIONS() {
  return new Response(null, { status: NO_CONTENT, headers: OAUTH_CORS });
}
