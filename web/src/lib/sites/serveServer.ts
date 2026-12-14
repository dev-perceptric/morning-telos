// The real deps for serveSite (src/lib/sites/serve.ts): the live site for a host (ours or the customer's own domain)
// from the database, the form's spam limits, the lead, booking requests (open times come from Cleo's rules and the
// workspace's time zone), and the emails to the owner. Sites are read with the server key, so each lookup is by the host's
// own slug and nothing else. A host's site is kept for 30 seconds so busy sites don't hit the database on each view.
import "server-only";
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { sendBuilt } from "../email.ts";
import { appUrl } from "../emailKit.ts";
import { cleanBooking, DEFAULT_BOOKING } from "../booking.ts";
import { siteBookingEmail, siteLeadEmail } from "../emails.ts";
import { adminClient, resendSettings } from "../serverAuth.ts";
import { hostEnv, siteOrigin, slugOfHost } from "./host.ts";
import { openSlots } from "./bookingSlots.ts";
import { turnstileKeys, verifyTurnstile } from "./turnstile.ts";
import type { Found, FormLead, Openings, ServeDeps } from "./serve.ts";
import type { StoredSite } from "./siteTools.ts";

const CACHE_MS = 30_000;
const CACHE_MAX = 500;
/** At most this many forms from one sender in 10 minutes, and from everyone to one site in an hour. */
const PER_WHO = 3;
const PER_SITE = 30;

const cache = new Map<string, { at: number; found: Found }>();
const openCache = new Map<string, { at: number; open: Openings }>();
/** Postgres's code for a unique index conflict: someone asked for that time first. */
const TAKEN = "23505";

/** Forget every cached site, for tests. */
export const clearSiteCache = () => {
  cache.clear();
  openCache.clear();
};

type SiteRow = { id: string; workspace_id: string; name: string; live_version: number | null };
const SITE_COLUMNS = "id, workspace_id, name, live_version";

/** What a site shows at this origin: its live version, or the offline page. */
async function shown(db: SupabaseClient, site: SiteRow, origin: string, turnstile?: string): Promise<Found> {
  if (site.live_version === null) return { offline: String(site.name) };
  const { data: v, error } = await db.from("site_versions").select("doc").eq("site_id", site.id).eq("workspace_id", site.workspace_id).eq("version", site.live_version).maybeSingle();
  if (error) throw new Error(error.message);
  if (!v) return { offline: String(site.name) };
  return { live: { workspaceId: String(site.workspace_id), origin, doc: v.doc as StoredSite, ...(turnstile ? { turnstile } : {}) } };
}

/**
 * The site for a host: <slug>.<SITES_DOMAIN>, which moves to the site's own domain once that's live, or a
 * customer's own domain that Cloudflare says is live (src/lib/sites/domains.ts).
 */
async function lookup(db: SupabaseClient, host: string): Promise<Found> {
  const env = hostEnv(process.env);
  const slug = slugOfHost(host, env);
  if (slug) {
    const { data: site, error } = await db.from("sites").select(SITE_COLUMNS).eq("slug", slug).maybeSingle();
    if (error) throw new Error(error.message);
    if (!site) return null;
    const { data: own, error: e2 } = await db.from("site_domains").select("hostname").eq("site_id", site.id).eq("state", "live").maybeSingle();
    if (e2) throw new Error(e2.message);
    if (own && site.live_version !== null) return { redirect: `https://${own.hostname}` };
    return shown(db, site as SiteRow, siteOrigin(slug, env), turnstileKeys().site);
  }
  const { data: domain, error } = await db.from("site_domains").select("site_id, workspace_id").eq("hostname", host).eq("state", "live").maybeSingle();
  if (error) throw new Error(error.message);
  if (!domain) return null;
  const { data: site, error: e2 } = await db.from("sites").select(SITE_COLUMNS).eq("id", domain.site_id).eq("workspace_id", domain.workspace_id).maybeSingle();
  if (e2) throw new Error(e2.message);
  return site ? shown(db, site as SiteRow, `https://${host}`) : null;
}

/** A short, one-way hash of the sender's address, for the form's spam limits. */
export const whoOf = (ip: string): string => createHash("sha256").update(`site-form:${ip}`).digest("hex");

/** The sender's address: Cloudflare's header when it's in front, else the first forwarded address. */
export function clientIp(h: Headers): string {
  return (h.get("cf-connecting-ip") ?? h.get("x-real-ip") ?? h.get("x-forwarded-for")?.split(",")[0] ?? "").trim() || "unknown";
}

const noteOf = (lead: FormLead): string => {
  const head = `From your website (${lead.page}) on ${new Date().toISOString().slice(0, "2026-01-01".length)}.`;
  return [head, ...(lead.phone ? [`Phone: ${lead.phone}`] : []), lead.message].filter(Boolean).join("\n");
};

/** The open times for a workspace: Cleo's rules, less the times already asked for or confirmed. */
export async function openingsOf(db: SupabaseClient, ws: string, now: Date): Promise<Openings> {
  const [prefs, w, taken] = await Promise.all([
    db.from("agent_prefs").select("settings").eq("workspace_id", ws).eq("agent", "forms").maybeSingle(),
    db.from("workspaces").select("timezone").eq("id", ws).maybeSingle(),
    db.from("site_bookings").select("starts_at").eq("workspace_id", ws).neq("status", "declined").gte("starts_at", now.toISOString()),
  ]);
  const failed = [prefs.error, w.error, taken.error].find(Boolean);
  if (failed) throw new Error(failed.message);
  const saved = (prefs.data?.settings as Record<string, unknown> | null)?.booking;
  const rules = saved ? cleanBooking(saved) : DEFAULT_BOOKING;
  const timezone = String(w.data?.timezone ?? "");
  const times = new Set(((taken.data ?? []) as { starts_at: string }[]).map((r) => new Date(r.starts_at).toISOString()));
  return { days: openSlots(rules, timezone, now, times), minutes: rules.length, timezone };
}

async function ownerEmails(db: SupabaseClient, ws: string): Promise<{ emails: string[]; workspace: string }> {
  const [{ data: owners, error }, { data: w }] = await Promise.all([
    db.from("workspace_members").select("email").eq("workspace_id", ws).eq("role", "owner"),
    db.from("workspaces").select("name").eq("id", ws).maybeSingle(),
  ]);
  if (error) throw new Error(error.message);
  const emails = ((owners ?? []) as { email: string | null }[]).map((o) => o.email).filter((e): e is string => Boolean(e));
  return { emails, workspace: String(w?.name ?? "") };
}

export function serveDeps(log: (message: string) => void, ip = ""): ServeDeps {
  const db = adminClient();
  if (!db) throw new Error("The server key isn't set.");
  const keys = turnstileKeys();
  return {
    ...(keys.secret ? { human: (token: string) => verifyTurnstile(token, keys.secret, ip) } : {}),
    async find(host) {
      const hit = cache.get(host);
      if (hit && Date.now() - hit.at < CACHE_MS) return hit.found;
      const found = await lookup(db, host);
      if (cache.size >= CACHE_MAX) cache.clear();
      cache.set(host, { at: Date.now(), found });
      return found;
    },
    async formAllowed(ws, who) {
      const { data, error } = await db.rpc("site_form_allow", { p_ws: ws, p_who: who, p_per_who: PER_WHO, p_per_site: PER_SITE });
      if (error) throw new Error(error.message);
      return data === true;
    },
    async saveLead(ws, lead) {
      const { error } = await db.rpc("site_form_lead", { p_ws: ws, p_name: lead.name, p_email: lead.email, p_phone: lead.phone, p_note: noteOf(lead) });
      if (error) throw new Error(error.message);
    },
    async notify(ws, _site, lead, origin) {
      const resend = resendSettings();
      if (!resend.key) return;
      const { emails, workspace } = await ownerEmails(db, ws);
      await Promise.all(emails.map((to) => sendBuilt([to], siteLeadEmail({ email: to, workspace, appUrl: appUrl() }, lead, origin), resend, { replyTo: lead.email })));
    },
    async openings(ws) {
      const hit = openCache.get(ws);
      if (hit && Date.now() - hit.at < CACHE_MS) return hit.open;
      const open = await openingsOf(db, ws, new Date());
      if (openCache.size >= CACHE_MAX) openCache.clear();
      openCache.set(ws, { at: Date.now(), open });
      return open;
    },
    async book(ws, lead, at, minutes) {
      const { error } = await db.from("site_bookings").insert({ workspace_id: ws, starts_at: at, minutes, name: lead.name, email: lead.email, phone: lead.phone, note: lead.message });
      openCache.delete(ws);
      if (error?.code === TAKEN) return false;
      if (error) throw new Error(error.message);
      const { error: noted } = await db.from("activity").insert({ workspace_id: ws, agent: "forms", text: `got a booking request from ${lead.name} on your website. Confirm or decline it on the Meetings tab.` });
      if (noted) log(`Booking activity wasn't saved: ${noted.message}`);
      return true;
    },
    async notifyBooking(ws, lead, when) {
      const resend = resendSettings();
      if (!resend.key) return;
      const { emails, workspace } = await ownerEmails(db, ws);
      await Promise.all(emails.map((to) => sendBuilt([to], siteBookingEmail({ email: to, workspace, appUrl: appUrl() }, lead, when), resend, { replyTo: lead.email })));
    },
    log,
    year: new Date().getFullYear(),
  };
}
