"use client";

// A bar on every page when the inbox sync found your LinkedIn signed out or held for a security check
// (src/lib/linkedin/sync.ts, supabase/044_linkedin_inbox.sql), so LinkedIn replies from leads never stop unnoticed.
// Go to Settings opens Settings, LinkedIn. Ported from the LinkedIn line of Omniscient's SyncBanner.tsx.

import type { SupabaseClient } from "@supabase/supabase-js";
import { useEffect, useState } from "react";
import { linkedinBannerText } from "@/lib/linkedin/limits";
import { navigate } from "./nav";

export function LinkedInBanner({ sb, ws, userId, path }: { sb: SupabaseClient; ws: string; userId: string; path: string }) {
  const [status, setStatus] = useState<string | null>(null);

  // Read again on each page, so the bar goes once the person connects again.
  useEffect(() => {
    let live = true;
    (async () => {
      const { data } = await sb.from("linkedin_accounts").select("status").eq("workspace_id", ws).eq("user_id", userId).in("status", ["reconnect", "restricted"]).limit(1);
      if (live) setStatus(((data ?? []) as { status: string }[])[0]?.status ?? null);
    })();
    return () => {
      live = false;
    };
  }, [sb, ws, userId, path]);

  const text = linkedinBannerText(status);
  if (!text) return null;
  return (
    <div className="note-box mb-4 flex flex-wrap items-center justify-between gap-3" role="status">
      <span>{text}</span>
      {path === "/settings/linkedin" ? null : (
        <button type="button" className="btn sm" onClick={() => navigate("/settings/linkedin")}>
          Go to Settings
        </button>
      )}
    </div>
  );
}
