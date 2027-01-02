"use client";

// Email Writer: ask for a new email, the replies Telos already wrote in the signed-in person's own inbox, how it writes
// for them, and the customer replies waiting for the business's approval. The person's own replies open in the Inbox,
// where they're sent. Row level security keeps both tables to their owner.
import type { SupabaseClient } from "@supabase/supabase-js";
import { useCallback, useEffect, useState } from "react";
import type { StoredFile } from "@/lib/attachments";
import { ago } from "@/lib/home";
import { MAILBOX_COLUMNS, MAIL_COLUMNS, writeAsk, type Mailbox, type MailThread } from "@/lib/mail";
import { can } from "@/lib/workspace";
import { HestiaInbox } from "./Inbox";
import { Icon } from "./icons";
import { navigate } from "./nav";
import type { Workspace } from "./Settings";
import { ErrorText, Initials, PageHead, Section, Switch } from "./ui";

const READY_LIMIT = 50;
const REFRESH_MS = 60_000;

export function EmailWriterPage({ sb, ws, userId, onStart, onAsk }: { sb: SupabaseClient; ws: Workspace; userId: string; onStart: (text: string, files: StoredFile[]) => void; onAsk: (text?: string) => void }) {
  const editor = can(ws.role, "chat");
  const [box, setBox] = useState<Mailbox | null | undefined>(undefined);
  const [ready, setReady] = useState<MailThread[] | null>(null);
  const [about, setAbout] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const b = await sb.from("mailboxes").select(MAILBOX_COLUMNS).eq("workspace_id", ws.id).eq("user_id", userId).maybeSingle();
    if (b.error) return setError("We couldn't load your inbox. Try again.");
    const mine = b.data as Mailbox | null;
    setBox(mine);
    if (!mine) return setReady([]);
    const t = await sb.from("mail_threads").select(MAIL_COLUMNS).eq("mailbox_id", mine.id).eq("label", "reply").eq("draft_state", "ready").order("last_at", { ascending: false }).limit(READY_LIMIT);
    if (t.error) return setError("We couldn't load your replies. Try again.");
    setError("");
    setReady((t.data ?? []) as MailThread[]);
  }, [sb, ws.id, userId]);
  useEffect(() => {
    // Loading from Supabase on first render is the point of this effect.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    const t = setInterval(() => void load(), REFRESH_MS);
    return () => clearInterval(t);
  }, [load]);

  async function turn(drafts: boolean) {
    if (!box) return;
    setBusy(true);
    const { error: e } = await sb.from("mailboxes").update({ drafts }).eq("id", box.id);
    setBusy(false);
    if (e) return setError("That didn't save. Try again.");
    setError("");
    setBox({ ...box, drafts });
  }

  const ask = writeAsk(about);
  return (
    <>
      <PageHead title="Email Writer" />
      {error ? <ErrorText>{error}</ErrorText> : null}
      <div className={box ? "cols" : undefined}>
      <div>
      {editor ? (
        <Section title="New email">
        <form
          className="card pad ew-new"
          onSubmit={(e) => {
            e.preventDefault();
            if (ask) onStart(ask, []);
          }}
        >
          <label className="sr" htmlFor="ew-about">
            What should it say?
          </label>
          <textarea id="ew-about" rows={3} maxLength={2000} value={about} onChange={(e) => setAbout(e.target.value)} placeholder="Tell Dana the quote is ready" />
          <button type="submit" className="btn primary" disabled={!ask}>
            Write it
          </button>
        </form>
        </Section>
      ) : null}

      <Section title="Ready to send" num={ready?.length || undefined}>
        <div className="card list">
          {(ready ?? []).map((t) => (
            <button key={t.id} type="button" className="row" onClick={() => navigate(`/inbox?email=${t.id}`)}>
              <Initials name={t.person_name || t.person_email} />
              <span className="main">
                <b>{t.person_name || t.person_email}</b>
                <small className="wrap">{t.subject || "(No subject)"}</small>
                <small>{(t.draft ?? "").replace(/\s+/g, " ").slice(0, 140)}</small>
              </span>
              <span className="cell">{ago(t.last_at)}</span>
            </button>
          ))}
          {ready === null && !error ? <div className="empty loading">Loading...</div> : null}
          {box === null || box?.status === "reconnect" ? (
            <div className="row">
              <Icon name="mail" />
              <span className="main">
                <b>{box ? "Your inbox signed out" : "Connect your inbox"}</b>
                <small>Telos drafts your replies</small>
              </span>
              <button type="button" className="btn primary sm" onClick={() => navigate("/inbox")}>
                Connect
              </button>
            </div>
          ) : ready && !ready.length ? (
            <div className="row">
              <span className="hint-s">{box?.drafts ? "All caught up" : "Drafts are off"}</span>
            </div>
          ) : null}
        </div>
      </Section>

      <HestiaInbox sb={sb} ws={ws} editor={editor} onAsk={onAsk} />
      </div>
      {box ? (
        <div className="cols-side">
        <Section title="Your style">
          <div className="card list">
            <div className="row">
              <span className="main">
                <b>Write reply drafts</b>
                <small className="wrap">A few credits each. You press Send.</small>
              </span>
              <Switch on={box.drafts} label="Write reply drafts" disabled={busy || !editor} onChange={(v) => void turn(v)} />
            </div>
            <div className="row">
              <span className="main">
                <b>How you write</b>
                <small className="wrap whitespace-pre-wrap">{box.voice || "Learned from your sent email"}</small>
              </span>
            </div>
          </div>
        </Section>
        </div>
      ) : null}
      </div>
    </>
  );
}
