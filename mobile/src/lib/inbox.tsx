// The person's own inbox, for the Inbox and Settings tabs. Ported from web/src/components/MailInbox.tsx: the list comes
// from the database as the person, so row level security decides who sees what, and a reply goes out only on Send.
import { CHECK_GAP_MS, MAIL_COLUMNS, MAIL_MESSAGES, MAILBOX_COLUMNS, type MailApp, type Mailbox, type MailThread } from "@web/mail.ts";
import { can } from "@web/workspace.ts";
import * as Haptics from "expo-haptics";
import * as Linking from "expo-linking";
import * as WebBrowser from "expo-web-browser";
import { createContext, use, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { AppState, Platform } from "react-native";
import { callApi, NoAnswer, say } from "./api";
import { useWork } from "./app";
import { beforeSignOut, holder } from "./hold";
import { sb } from "./supabase";

const LIST_LIMIT = 200;
const REFRESH_MS = 60_000;
const CHECKING_MS = 5_000;
const SENT_MS = 4_000;

type Job = { thread: string; text: string; last: string; to: string; lastAt: string };
export type Toast = { kind: "held" | "sending" | "sent" | "failed"; thread: string; text: string };
type Inbox = {
  /** undefined while it's being read, null with no inbox connected. */
  box: Mailbox | null | undefined;
  threads: MailThread[] | null;
  editor: boolean;
  live: boolean;
  checking: boolean;
  busy: boolean;
  error: string;
  /** The last read didn't work, so the list may be missing new email. */
  failed: boolean;
  note: string;
  toast: Toast | null;
  texts: Record<string, string>;
  check: () => Promise<void>;
  connect: (toolkit: MailApp) => Promise<void>;
  change: (patch: { organize?: boolean; drafts?: boolean }) => Promise<void>;
  disconnect: () => Promise<void>;
  setText: (thread: string, text: string) => void;
  drafted: (thread: string, d: Pick<MailThread, "draft" | "draft_state">) => void;
  send: (job: Job) => void;
  undo: () => void;
  hideToast: () => void;
};
const Ctx = createContext<Inbox | null>(null);
export function useInbox(): Inbox {
  const v = use(Ctx);
  if (!v) throw new Error("Use this inside InboxProvider.");
  return v;
}

const buzz = (kind: Haptics.NotificationFeedbackType) => Platform.OS !== "web" && void Haptics.notificationAsync(kind).catch(() => {});
const without = (x: Record<string, string>, key: string) => Object.fromEntries(Object.entries(x).filter(([k]) => k !== key));

export function InboxProvider({ children }: { children: ReactNode }) {
  const { ws, userId } = useWork();
  const editor = can(ws.role, "connectInbox");
  const [box, setBox] = useState<Mailbox | null | undefined>(undefined);
  const [rows, setRows] = useState<MailThread[] | null>(null);
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [failed, setFailed] = useState(false);
  const [note, setNote] = useState("");
  const [toast, setToast] = useState<Toast | null>(null);
  /** Replies the person has started, by thread, so opening another email doesn't lose them. */
  const [texts, setTexts] = useState<Record<string, string>>({});
  /** Threads answered here, with the last email's time then. The next read gives them their new label. */
  const [answered, setAnswered] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    const b = await sb.from("mailboxes").select(MAILBOX_COLUMNS).eq("workspace_id", ws.id).eq("user_id", userId).maybeSingle();
    setFailed(Boolean(b.error));
    if (b.error) return setError("We couldn't load your inbox. Check your connection and try again.");
    const mine = b.data as Mailbox | null;
    setBox(mine);
    if (!mine) {
      setError("");
      return setRows([]);
    }
    const t = await sb.from("mail_threads").select(MAIL_COLUMNS).eq("mailbox_id", mine.id).order("last_at", { ascending: false }).limit(LIST_LIMIT);
    setFailed(Boolean(t.error));
    if (t.error) return setError("We couldn't load your email. Check your connection and try again.");
    setError("");
    setRows((t.data ?? []) as MailThread[]);
  }, [ws.id, userId]);
  useEffect(() => {
    void load();
    const t = setInterval(() => AppState.currentState === "active" && void load(), checking ? CHECKING_MS : REFRESH_MS);
    return () => clearInterval(t);
  }, [load, checking]);

  const askedAt = useRef(0);
  const ask = useCallback(
    async (pressed: boolean) => {
      if (!pressed && Date.now() - askedAt.current < CHECK_GAP_MS) return;
      askedAt.current = Date.now();
      setChecking(true);
      let failed = "";
      try {
        await callApi("/api/mailbox/check", { workspaceId: ws.id });
      } catch (e) {
        if (pressed) failed = say(e);
      }
      await load();
      if (failed) setError(failed);
      setChecking(false);
    },
    [ws.id, load],
  );
  const live = editor && box?.status === "active";
  const boxId = live ? box.id : null;
  useEffect(() => {
    if (!boxId) return;
    void ask(false);
    const sub = AppState.addEventListener("change", (s) => s === "active" && void ask(false));
    return () => sub.remove();
  }, [boxId, ask]);

  // ─────────────── sending ───────────────
  const deliver = useCallback(
    async (j: Job) => {
      setToast({ kind: "sending", thread: j.thread, text: `Sending to ${j.to}` });
      try {
        const out = await callApi<{ to: string }>("/api/mailbox/send", { workspaceId: ws.id, threadId: j.thread, text: j.text, last: j.last });
        setTexts((x) => ({ ...x, [j.thread]: "" }));
        setToast({ kind: "sent", thread: j.thread, text: `Sent to ${out.to}` });
        buzz(Haptics.NotificationFeedbackType.Success);
        return true;
      } catch (e) {
        // Nothing is lost: the words stay in the reply box, and the email goes back to "To reply".
        setAnswered((x) => without(x, j.thread));
        setToast({ kind: "failed", thread: j.thread, text: e instanceof NoAnswer ? MAIL_MESSAGES.unsure : say(e, MAIL_MESSAGES.notSent) });
        buzz(Haptics.NotificationFeedbackType.Error);
        return false;
      }
    },
    [ws.id],
  );
  const [outbox] = useState(() => holder<Job>(deliver));
  useEffect(() => {
    // The phone stops timers once the app is put away, so a held reply goes right then.
    const sub = AppState.addEventListener("change", (s) => s === "background" && void outbox.flush());
    const off = beforeSignOut(outbox.flush);
    return () => {
      sub.remove();
      off();
      void outbox.flush();
    };
  }, [outbox]);
  useEffect(() => {
    if (toast?.kind !== "sent") return;
    const t = setTimeout(() => setToast(null), SENT_MS);
    return () => clearTimeout(t);
  }, [toast]);

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setNote("");
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(say(e));
    }
    setBusy(false);
  }

  const value: Inbox = {
    box,
    // An email answered here leaves "To reply" at once.
    threads: rows?.map((t) => (answered[t.id] === t.last_at && t.label === "reply" ? { ...t, label: "waiting" as const } : t)) ?? null,
    editor,
    live,
    checking,
    busy,
    error,
    failed,
    note,
    toast,
    texts,
    check: () => (live ? ask(true) : load()),
    connect: (toolkit) =>
      run(async () => {
        const { url } = await callApi<{ url: string }>("/api/mailbox/connect", { workspaceId: ws.id, toolkit, from: "app" });
        const back = await WebBrowser.openAuthSessionAsync(url, Linking.createURL("inbox"));
        await load();
        if (back.type !== "success") return;
        const q = new URL(back.url).searchParams;
        if (q.get("app") === "error") throw new Error(q.get("reason") || MAIL_MESSAGES.failed);
        setNote(MAIL_MESSAGES.connected);
      }),
    change: (patch) =>
      run(async () => {
        if (!box) return;
        const { error: e } = await sb.from("mailboxes").update(patch).eq("id", box.id);
        if (e) throw new Error("That didn't save. Try again.");
        setBox({ ...box, ...patch });
      }),
    disconnect: () =>
      run(async () => {
        if (!box) return;
        const { error: e } = await sb.from("mailboxes").delete().eq("id", box.id);
        if (e) throw new Error("That didn't work. Try again.");
        setBox(null);
        setRows([]);
        setTexts({});
        setNote("Your inbox is disconnected. The labels and drafts already in it stay there.");
      }),
    setText: (thread, text) => setTexts((x) => ({ ...x, [thread]: text })),
    drafted: (thread, d) => {
      setRows((xs) => xs?.map((x) => (x.id === thread ? { ...x, ...d } : x)) ?? null);
      if (d.draft) setTexts((x) => ({ ...x, [thread]: d.draft! }));
    },
    send: (j) => {
      outbox.hold(j);
      setTexts((x) => ({ ...x, [j.thread]: j.text }));
      setAnswered((x) => ({ ...x, [j.thread]: j.lastAt }));
      setToast({ kind: "held", thread: j.thread, text: `Sending to ${j.to}` });
    },
    undo: () => {
      const j = outbox.undo();
      if (!j) return;
      setAnswered((x) => without(x, j.thread));
      setToast(null);
    },
    hideToast: () => setToast(null),
  };
  return <Ctx value={value}>{children}</Ctx>;
}
