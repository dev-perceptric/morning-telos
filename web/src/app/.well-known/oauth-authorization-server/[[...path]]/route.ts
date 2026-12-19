import { authServerMetadata, OAUTH_CORS } from "@/lib/oauth";
import { appOrigin } from "@/lib/serverAuth";

// OAuth server details for MCP apps (RFC 8414): where to register, sign in and get tokens. The consent page is
// /connect. Copied from Omniscient. Also served at /.well-known/oauth-authorization-server/api/mcp.
const NO_CONTENT = 204;

export function GET(request: Request) {
  return Response.json(authServerMetadata(appOrigin(request)), { headers: { ...OAUTH_CORS, "Cache-Control": "public, max-age=3600" } });
}

export function OPTIONS() {
  return new Response(null, { status: NO_CONTENT, headers: OAUTH_CORS });
}
