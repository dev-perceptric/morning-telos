"use client";

// The pages behind Telos's work: goals, leads, campaigns, posts and visibility. They have no place in the
// menu or search. Cards in the chat and Spaces open them (src/lib/routes.ts WORK).

import type { SupabaseClient } from "@supabase/supabase-js";
import { WORK, type WorkPage as Work } from "@/lib/routes";
import { can } from "@/lib/workspace";
import { IrisCampaigns } from "./Campaigns";
import { AthenaGoals } from "./Goals";
import { HermesLeads } from "./Leads";
import { navigate } from "./nav";
import { SocialPosts } from "./Posts";
import type { Workspace } from "./Settings";
import { useSocialReconnect } from "./Social";
import { PageHead } from "./ui";
import { SeoVisibility } from "./Visibility";

export function WorkPage({ sb, ws, work, onAsk }: { sb: SupabaseClient; ws: Workspace; work: Work; onAsk: (text?: string) => void }) {
  const editor = can(ws.role, "chat");
  const social = useSocialReconnect(sb, ws, { to: "settings" });
  const p = { sb, ws, editor, onAsk };
  return (
    <>
      <PageHead title={WORK[work].title} sub={WORK[work].sub} />
      {work === "goals" ? (
        <AthenaGoals {...p} />
      ) : work === "leads" ? (
        <HermesLeads {...p} />
      ) : work === "campaigns" ? (
        <IrisCampaigns {...p} onSettings={() => navigate("/settings/telos")} />
      ) : work === "posts" ? (
        <SocialPosts {...p} onAsk={() => onAsk()} onReconnect={(n) => (social.admin ? void social.reconnect(n) : navigate("/settings/social"))} />
      ) : (
        <SeoVisibility {...p} onAsk={() => onAsk()} onAskWeb={onAsk} />
      )}
    </>
  );
}
