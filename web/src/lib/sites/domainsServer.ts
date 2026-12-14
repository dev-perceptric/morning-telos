// The real deps for custom domains (src/lib/sites/domains.ts): the site_domains table with the server key,
// Cloudflare for SaaS with CLOUDFLARE_SITES_TOKEN on CLOUDFLARE_SITES_ZONE_ID, and DNS over HTTPS. Every call is
// for one workspace, except the worker's list of domains to check.
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cfClient, dohCnames, type DomainDeps, type DomainRow } from "./domains.ts";
import { hostEnv } from "./host.ts";

const COLUMNS = "workspace_id, site_id, hostname, cf_id, state, problem, txt_name, txt_value, checked_at, live_at";
const MINUTE_MS = 60_000;
/** A domain that isn't live yet is checked at most this often. */
const PENDING_EVERY_MIN = 2;
/** A live domain is checked once a day, in case its records changed. */
const LIVE_EVERY_MIN = 1440;
/** A domain still not live after this many days is only checked when the owner clicks Check again. */
const GIVE_UP_DAYS = 14;
const DAY_MIN = 1440;

const ago = (now: Date, minutes: number) => new Date(now.getTime() - minutes * MINUTE_MS).toISOString();

/** The name customers' CNAME records point at: SITES_CNAME_TARGET, or customers.<SITES_DOMAIN>. */
export function cnameTarget(env: Record<string, string | undefined>): string {
  const sites = hostEnv(env).sitesDomain;
  return (env.SITES_CNAME_TARGET ?? "").trim().toLowerCase() || (sites ? `customers.${sites}` : "");
}

export function domainDeps(db: SupabaseClient, log?: (message: string) => void): DomainDeps {
  const token = process.env.CLOUDFLARE_SITES_TOKEN?.trim() ?? "";
  const zone = process.env.CLOUDFLARE_SITES_ZONE_ID?.trim() ?? "";
  const must = (r: { error: { message: string } | null }) => {
    if (r.error) throw new Error(r.error.message);
  };
  return {
    cf: token && zone ? cfClient({ token, zone, fetch }) : null,
    cnames: dohCnames(fetch),
    async load(ws) {
      const { data, error } = await db.from("site_domains").select(COLUMNS).eq("workspace_id", ws).maybeSingle();
      if (error) throw new Error(error.message);
      return (data as DomainRow | null) ?? null;
    },
    async siteOf(ws) {
      const { data, error } = await db.from("sites").select("id").eq("workspace_id", ws).maybeSingle();
      if (error) throw new Error(error.message);
      return (data as { id: string } | null)?.id ?? null;
    },
    async hostnameTaken(hostname) {
      const { count, error } = await db.from("site_domains").select("hostname", { count: "exact", head: true }).eq("hostname", hostname);
      if (error) throw new Error(error.message);
      return (count ?? 0) > 0;
    },
    insert: async (row) => must(await db.from("site_domains").insert(row)),
    update: async (ws, patch) => must(await db.from("site_domains").update(patch).eq("workspace_id", ws)),
    remove: async (ws) => must(await db.from("site_domains").delete().eq("workspace_id", ws)),
    async pending(limit) {
      const now = new Date();
      const [waiting, live] = await Promise.all([
        db.from("site_domains").select(COLUMNS).neq("state", "live").lt("checked_at", ago(now, PENDING_EVERY_MIN)).gt("created_at", ago(now, GIVE_UP_DAYS * DAY_MIN)).order("checked_at").limit(limit),
        db.from("site_domains").select(COLUMNS).eq("state", "live").lt("checked_at", ago(now, LIVE_EVERY_MIN)).order("checked_at").limit(limit),
      ]);
      if (waiting.error) throw new Error(waiting.error.message);
      if (live.error) throw new Error(live.error.message);
      return [...((waiting.data ?? []) as DomainRow[]), ...((live.data ?? []) as DomainRow[])].slice(0, limit);
    },
    async announce(row) {
      must(await db.from("activity").insert({ workspace_id: row.workspace_id, agent: "web", thread_id: null, approval_id: null, text: `connected ${row.hostname}. Your website is live at https://${row.hostname}` }));
      // The owner's own domain takes the place of our address as the workspace's website.
      const { data: site } = await db.from("sites").select("slug").eq("workspace_id", row.workspace_id).maybeSingle();
      const env = hostEnv(process.env);
      const ours = site?.slug && env.sitesDomain ? `${site.slug}.${env.sitesDomain}` : null;
      const { error } = await db.rpc("site_claim_website", { p_ws: row.workspace_id, p_host: row.hostname, p_replace: ours });
      if (error) log?.(`The website address wasn't saved for ${row.workspace_id}: ${error.message}`);
    },
    target: cnameTarget(process.env),
    env: hostEnv(process.env),
    now: () => new Date(),
    log,
  };
}
