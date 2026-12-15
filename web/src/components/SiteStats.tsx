"use client";

// Visits and form fills for the live website, under the preview on Archon's Pages tab (src/lib/sites/stats.ts).
// Members read the counts through RLS: site_visits, leads from the site and booking requests.
import type { SupabaseClient } from "@supabase/supabase-js";
import { useEffect, useState } from "react";
import { statsSince, statsText, sumViews, type SiteStats as Stats } from "@/lib/sites/stats";

export function SiteStats({ sb, wsId }: { sb: SupabaseClient; wsId: string }) {
  const [stats, setStats] = useState<Stats | null>(null);

  useEffect(() => {
    let on = true;
    (async () => {
      const since = statsSince();
      const [v, f, b] = await Promise.all([
        sb.from("site_visits").select("views").eq("workspace_id", wsId).gte("day", since.day),
        sb.from("leads").select("id", { count: "exact", head: true }).eq("workspace_id", wsId).eq("source", "site").gte("created_at", since.at),
        sb.from("site_bookings").select("id", { count: "exact", head: true }).eq("workspace_id", wsId).gte("created_at", since.at),
      ]);
      if (!on || v.error || f.error || b.error) return;
      setStats({ visits: sumViews((v.data ?? []) as { views: number }[]), forms: f.count ?? 0, bookings: b.count ?? 0 });
    })();
    return () => {
      on = false;
    };
  }, [sb, wsId]);

  if (!stats) return null;
  return <p className="site-stats">{statsText(stats)}</p>;
}
