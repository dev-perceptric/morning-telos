import { hostEnv } from "@/lib/sites/host";

// GET /api/sites/config: the domain live sites use (SITES_DOMAIN), so the Pages tab can link to a live site. Public:
// the domain is in every live site's address anyway. Empty when publishing isn't set up.
export const dynamic = "force-dynamic";

export function GET() {
  return Response.json({ sitesDomain: hostEnv(process.env).sitesDomain }, { headers: { "Cache-Control": "no-store" } });
}
