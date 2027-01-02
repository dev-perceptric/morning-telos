// Who is signed in, which workspace they're in and whether they said yes to AI reading their work.
import AsyncStorage from "@react-native-async-storage/async-storage";
import type { Session } from "@supabase/supabase-js";
import type { Role } from "@web/workspace.ts";
import { createContext, use, useCallback, useEffect, useState, type ReactNode } from "react";
import { forgetPhone } from "./alerts";
import { leave } from "./hold";
import { sb } from "./supabase";

export type Workspace = { id: string; name: string; role: Role };
type State = {
  /** undefined while it's being read. */
  session: Session | null | undefined;
  workspaces: Workspace[] | undefined;
  ws: Workspace | null;
  agreed: boolean | undefined;
  problem: string;
  pick: (id: string) => void;
  /** Reads the workspaces again: how many there are, or null when it didn't work. */
  reload: () => Promise<number | null>;
  agree: () => Promise<void>;
  /** Throws when a reply still waiting to go didn't send. */
  signOut: () => Promise<void>;
};
const Ctx = createContext<State | null>(null);
export function useApp(): State {
  const v = use(Ctx);
  if (!v) throw new Error("Use this inside AppProvider.");
  return v;
}
/** For screens behind sign-in: the person and their workspace, always there. */
export function useWork(): { ws: Workspace; userId: string } {
  const { ws, session } = useApp();
  if (!ws || !session) throw new Error("Sign in first.");
  return { ws, userId: session.user.id };
}

const agreedKey = (user: string) => `ai-ok:1:${user}`;
const wsKey = (user: string) => `ws:${user}`;
type Row = { role: Role; workspace: { id: string; name: string } | null };

export function AppProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [workspaces, setWorkspaces] = useState<Workspace[] | undefined>(undefined);
  const [picked, setPicked] = useState<string | null>(null);
  const [agreed, setAgreed] = useState<boolean | undefined>(undefined);
  const [problem, setProblem] = useState("");
  const userId = session?.user.id;

  useEffect(() => {
    const { data } = sb.auth.onAuthStateChange((_, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);

  const load = useCallback(async (user: string) => {
    const { data, error } = await sb.from("workspace_members").select("role, created_at, workspace:workspaces(id, name)").eq("user_id", user).order("created_at");
    if (error) {
      setProblem("We couldn't load your workspace. Check your connection and try again.");
      return null;
    }
    setProblem("");
    const list = ((data ?? []) as unknown as Row[]).flatMap((r) => (r.workspace ? [{ ...r.workspace, role: r.role }] : []));
    setWorkspaces(list);
    return list.length;
  }, []);

  useEffect(() => {
    let on = true;
    const start = async () => {
      if (!userId) {
        setWorkspaces(undefined);
        setAgreed(undefined);
        return;
      }
      const [ok, last] = await Promise.all([AsyncStorage.getItem(agreedKey(userId)), AsyncStorage.getItem(wsKey(userId))]);
      if (!on) return;
      setAgreed(ok === "yes");
      setPicked(last);
      await load(userId);
    };
    void start();
    return () => {
      on = false;
    };
  }, [userId, load]);

  const value: State = {
    session,
    workspaces,
    ws: workspaces?.find((w) => w.id === picked) ?? workspaces?.[0] ?? null,
    agreed,
    problem,
    pick: (id) => {
      if (!workspaces?.some((w) => w.id === id)) return;
      setPicked(id);
      if (userId) void AsyncStorage.setItem(wsKey(userId), id);
    },
    reload: async () => (userId ? load(userId) : null),
    agree: async () => {
      if (!userId) return;
      await AsyncStorage.setItem(agreedKey(userId), "yes");
      setAgreed(true);
    },
    // A held reply goes, and this phone stops getting this person's alerts, while they can still say so.
    signOut: () => leave(forgetPhone, () => sb.auth.signOut({ scope: "local" })),
  };
  return <Ctx value={value}>{children}</Ctx>;
}
