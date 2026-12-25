// What can start an automation in a connected app: Composio's triggers for the app's toolkit, like a new Gmail message
// (GET /api/v3.1/triggers_types), turned on for the workspace's own connection
// (POST /api/v3.1/trigger_instances/<slug>/upsert). Composio watches the app and sends each event to our address,
// signed with the project's webhook secret. Request shapes were checked against @composio/client 2.7.0.
// Not "server-only", so the tests load it; only server code calls it.

import { AppSetupError, withTries, type ActionOpts, type Conn, type JsonSchema } from "./actions.ts";
import { TOOLKITS } from "./catalog.ts";
import { composioCall } from "./composio.ts";

export type EventType = { slug: string; name: string; description: string; config: JsonSchema; gives: JsonSchema };
type EventItem = { slug?: string; name?: string; description?: string; config?: JsonSchema; payload?: JsonSchema; requires_webhook_endpoint_setup?: boolean };

/** The event Composio sends when a trigger fires. */
export const TRIGGER_EVENT = "composio.trigger.message";
/** The webhook format we read (readEvent in src/lib/automations/appRuns.ts). */
const VERSION = "V3";
const PAGE = "50";
const MAX_PAGES = 4;
const MAX_ABOUT = 600;
const KEEP_MS = 600_000;
const cache = new Map<string, { at: number; events: EventType[] }>();

/**
 * The toolkit's triggers, kept for ten minutes. One that needs a webhook set up by hand in the app's own developer
 * page is left out, because it would never fire.
 */
export async function eventsOf(toolkit: string, o: ActionOpts = {}): Promise<EventType[]> {
  if (!TOOLKITS[toolkit]) throw new AppSetupError("That app can't be connected here.");
  const hit = cache.get(toolkit);
  if (hit && Date.now() - hit.at < KEEP_MS) return hit.events;
  const page = async (cursor: string, left: number): Promise<EventItem[]> => {
    const q = new URLSearchParams({ toolkit_slugs: toolkit, limit: PAGE, ...(cursor ? { cursor } : {}) });
    const d = await withTries(() => composioCall<{ items?: EventItem[]; next_cursor?: string | null }>(`/api/v3.1/triggers_types?${q}`, o), o);
    const items = d.items ?? [];
    return d.next_cursor && left > 1 ? [...items, ...(await page(d.next_cursor, left - 1))] : items;
  };
  const prefix = `${toolkit.toUpperCase()}_`;
  const events = (await page("", MAX_PAGES))
    .filter((x) => x.slug?.toUpperCase().startsWith(prefix) && !x.requires_webhook_endpoint_setup)
    .map((x) => ({ slug: x.slug!.toUpperCase(), name: x.name ?? x.slug!, description: (x.description ?? "").slice(0, MAX_ABOUT), config: x.config ?? {}, gives: x.payload ?? {} }));
  cache.set(toolkit, { at: Date.now(), events });
  return events;
}

/** Forget the cached triggers (tests). */
export const forgetEvents = () => cache.clear();

type Subscription = { id: string; webhook_url: string; version: string; enabled_events: string[]; secret: string };
const ready = (s: Subscription) => s.version === VERSION && s.enabled_events.includes(TRIGGER_EVENT);

/** The project's webhook subscription, which signs every event, or null when there is none yet. */
export async function subscription(o: ActionOpts = {}): Promise<Subscription | null> {
  const d = await withTries(() => composioCall<{ items?: Subscription[] }>("/api/v3.1/webhook_subscriptions?limit=1", o), o);
  return d.items?.[0] ?? null;
}

/**
 * Makes sure the project has a subscription that sends trigger events in the format we read. One that points at
 * another address belongs to something else, so it is never changed: each of our triggers names its own address.
 */
async function ensureSubscription(url: string, o: ActionOpts): Promise<void> {
  const body = JSON.stringify({ webhook_url: url, enabled_events: [TRIGGER_EVENT], version: VERSION });
  const now = await subscription(o);
  if (!now) {
    await composioCall("/api/v3.1/webhook_subscriptions", { ...o, method: "POST", body });
    return;
  }
  if (ready(now)) return;
  if (now.webhook_url !== url) throw new AppSetupError("Your apps can't start automations on this server yet. Morning Telos needs to finish setting it up.");
  await composioCall(`/api/v3.1/webhook_subscriptions/${encodeURIComponent(now.id)}`, { ...o, method: "PATCH", body });
}

/** Turns a trigger on for a connection. Its events go to url. Returns Composio's id for it. */
export async function startEvent(conn: Conn, slug: string, config: Record<string, unknown>, url: string, o: ActionOpts = {}): Promise<string> {
  await ensureSubscription(url, o);
  const d = await composioCall<{ trigger_id?: string }>(`/api/v3.1/trigger_instances/${encodeURIComponent(slug)}/upsert`, {
    ...o,
    method: "POST",
    body: JSON.stringify({ connected_account_id: conn.account, user_id: conn.user, trigger_config: config, egress_url: url }),
  });
  if (!d?.trigger_id) throw new Error("Composio didn't say which trigger it turned on.");
  return d.trigger_id;
}

/** Removes a trigger at Composio. */
export async function stopEvent(triggerId: string, o: ActionOpts = {}): Promise<void> {
  await composioCall(`/api/v3.1/trigger_instances/manage/${encodeURIComponent(triggerId)}`, { ...o, method: "DELETE" });
}
