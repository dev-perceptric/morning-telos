"use client";

// The pages behind Telos's work: goals, leads, customer replies, calendar, campaigns, posts and visibility. They have
// no place in the menu. Cards in the chat, Spaces and search open them (src/lib/routes.ts WORK).

import type { SupabaseClient } from "@supabase/supabase-js";
import { WORK, type WorkPage as Work } from "@/lib/routes";
import { can } from "@/lib/workspace";
import { IrisCampaigns } from "./Campaigns";
import { AthenaGoals } from "./Goals";
import { HestiaInbox } from "./Inbox";
import { HermesLeads } from "./Leads";
import { HoraMeetings } from "./Meetings";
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
      ) : work === "replies" ? (
        <HestiaInbox {...p} />
      ) : work === "calendar" ? (
        <HoraMeetings {...p} />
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
