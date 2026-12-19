import { createHash } from "node:crypto";
import { CARD_TYPE, serverCard } from "@/lib/mcp/discovery";
import { appOrigin } from "@/lib/serverAuth";

// The MCP Server Card (SEP-2127): what an AI agent needs to find and connect to Morning Telos's MCP server, at
// <server address>/server-card. Public, with no workspace data in it. Open CORS, an ETag and an hour of caching.
// Copied from Omniscient's src/app/api/mcp/server-card/route.ts.

const NOT_MODIFIED = 304;
const NO_CONTENT = 204;
const HASH_CHARS = 16;
const HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET",
  "Access-Control-Allow-Headers": "Content-Type, If-None-Match",
  "Access-Control-Expose-Headers": "ETag",
  "Cache-Control": "public, max-age=3600",
};

export function GET(request: Request) {
  const body = JSON.stringify(serverCard(`${appOrigin(request)}/api/mcp`));
  const etag = `"${createHash("sha256").update(body).digest("hex").slice(0, HASH_CHARS)}"`;
  if (request.headers.get("if-none-match") === etag) return new Response(null, { status: NOT_MODIFIED, headers: { ...HEADERS, ETag: etag } });
  // The card's own media type when the client asks for it, plain JSON for everyone else.
  const type = (request.headers.get("accept") ?? "").includes(CARD_TYPE) ? CARD_TYPE : "application/json";
  return new Response(body, { headers: { ...HEADERS, ETag: etag, "Content-Type": type } });
}

export function OPTIONS() {
  return new Response(null, { status: NO_CONTENT, headers: HEADERS });
}
