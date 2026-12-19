"use client";

// What the Integrations page and the connect cards in the chat share: the workspace's connections from
// POST /api/apps/list, and opening an app's sign-in in a new tab (Composio's page, or WordPress's own Approve
// screen), so the chat can wait for it and carry on.

import type { SupabaseClient } from "@supabase/supabase-js";
import { useCallback, useEffect, useState } from "react";
import type { IntegrationState } from "@/lib/integrations";
import { callApi, message } from "./nav";

export type AppsList = {
  on: boolean;
  connectable: string[];
  connections: { id: string; toolkit: string; status: "active" | "reconnect"; label: string | null }[];
  wordpress?: { site: string; login: string; status: "active" | "reconnect" } | null;
  social?: number;
};

/** The list as the integration helpers read it. */
export const stateOf = (l: AppsList): IntegrationState => ({ on: l.on, connectable: l.connectable, connections: l.connections, wordpress: l.wordpress?.status ?? null, social: l.social ?? 0 });

/** The workspace's apps, read as the signed-in person, and a way to read them again. */
export function useAppsList(sb: SupabaseClient, ws: string) {
  const [list, setList] = useState<AppsList | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(async (): Promise<AppsList | null> => {
    try {
      const l = await callApi<AppsList>(sb, "/api/apps/list", { workspaceId: ws });
      setList(l);
      setError("");
      return l;
    } catch (e) {
      setError(message(e));
      return null;
    }
  }, [sb, ws]);
  useEffect(() => {
    // Loading from the server on first render is the point of this effect.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);
  return { list, error, load };
}

/** The sign-in page's address for an app: Composio's, or the WordPress site's own (`site` is its address). */
export async function connectUrl(sb: SupabaseClient, ws: string, app: string, site = ""): Promise<string> {
  const { url } =
    app === "wordpress"
      ? await callApi<{ url: string }>(sb, "/api/apps/wordpress", { workspaceId: ws, action: "connect", site })
      : await callApi<{ url: string }>(sb, "/api/apps/connect", { workspaceId: ws, toolkit: app });
  return url;
}

/**
 * Opens the app's sign-in in a new tab. The tab opens on the click, so pop-up blockers let it through, and then goes to
 * the sign-in page. Throws the server's words when it can't.
 */
export async function openConnectTab(sb: SupabaseClient, ws: string, app: string, site = ""): Promise<void> {
  const tab = window.open("", "_blank");
  try {
    const url = await connectUrl(sb, ws, app, site);
    if (tab) {
      tab.opener = null;
      tab.location.href = url;
    } else window.open(url, "_blank", "noopener");
  } catch (e) {
    tab?.close();
    throw e;
  }
}
