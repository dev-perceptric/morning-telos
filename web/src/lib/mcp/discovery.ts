// How other AI agents find Morning Telos's MCP server before they connect: the MCP Server Card (SEP-2127, an MCP
// extension), served at <server address>/server-card (src/app/api/mcp/server-card). Copied from Omniscient's
// src/lib/mcp/discovery.ts, without the MCP Registry entry (Morning Telos isn't published there yet). Pure.

import { VERSIONS } from "./protocol.ts";

export const MCP_NAME = "com.morningtelos.chat/team";
/** The server's version, the same as serverInfo.version in initialize. */
export const MCP_VERSION = "1.0.0";
export const MCP_TITLE = "Morning Telos";
/** At most 100 characters (the card's schema). */
export const MCP_DESCRIPTION = "Talk to your AI team, approve their work, and read your leads, meetings and morning summary.";
export const MCP_URL = "https://chat.morningtelos.com/api/mcp";
export const WEBSITE = "https://morningtelos.com";
export const SERVER_CARD_SCHEMA = "https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json";
export const CARD_TYPE = "application/mcp-server-card+json";

/** The Server Card for the server at `url` (the app's own address, so a staging app describes itself). */
export function serverCard(url = MCP_URL) {
  return {
    $schema: SERVER_CARD_SCHEMA,
    name: MCP_NAME,
    version: MCP_VERSION,
    title: MCP_TITLE,
    description: MCP_DESCRIPTION,
    websiteUrl: WEBSITE,
    remotes: [{ type: "streamable-http", url, supportedProtocolVersions: VERSIONS }],
  };
}
