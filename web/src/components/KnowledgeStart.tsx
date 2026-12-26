"use client";

// The first step after sign-up: teach the team the business. We read the website while the owner answers three short
// questions and adds files, and it all lands in Knowledge. Everything can be skipped. Home's Finish setup opens it
// again at /knowledge/start until someone adds a doc.

import type { SupabaseClient } from "@supabase/supabase-js";
import { useEffect, useRef, useState } from "react";
import { UPLOAD_TYPES } from "@/lib/knowledge";
import { basicsDoc, canTeach, MAX_ANSWER, mayOffer, NO_ANSWERS, QUESTIONS, siteAnswers, type Answers } from "@/lib/knowledgeStart";
import { cleanWebsite } from "@/lib/signup";
import { saveToKnowledge } from "@/lib/uploads";
import { can } from "@/lib/workspace";
import { Icon, Mark } from "./icons";
import { message, navigate, readLocal, useRoute, writeLocal } from "./nav";
import type { Workspace } from "./Settings";
import { btnPrimary, btnSecondary, ErrorText, input, label } from "./ui";

const seenKey = (ws: string) => `mt.knowledgeStart.${ws}`;

/** Opens the step for the owner of a new workspace with nothing in Knowledge yet, or at its own address. Otherwise the app. */
export function KnowledgeDoor({ sb, ws, onChanged, children }: { sb: SupabaseClient; ws: Workspace; onChanged: () => void; children: React.ReactNode }) {
  const page = useRoute().page;
  const [offer] = useState(() => mayOffer({ role: ws.role, createdAt: ws.created_at, seen: readLocal(seenKey(ws.id)) === "1" }, Date.now()));
  // Whether to open by itself. null while we look for docs.
  const [open, setOpen] = useState<boolean | null>(offer ? null : false);
  useEffect(() => {
    if (!offer) return;
    let live = true;
    sb.from("knowledge_docs")
      .select("id", { count: "exact", head: true })
      .eq("workspace_id", ws.id)
      .neq("source", "website")
      .then(({ count, error }) => live && setOpen(!error && count === 0));
    return () => {
      live = false;
    };
  }, [sb, ws.id, offer]);

  const asked = page === "knowledgeStart" && canTeach(ws.role);
  if (!asked && (page !== "home" || open === false)) return children;
  if (!asked && open === null)
    return (
      <div className="boot" aria-busy="true">
        Loading...
      </div>
    );
  return (
    <KnowledgeStart
      sb={sb}
      ws={ws}
      onDone={() => {
        writeLocal(seenKey(ws.id), "1");
        setOpen(false);
        navigate("/", true);
        onChanged();
      }}
    />
  );
}

type Site = "none" | "reading" | "done" | "failed";

/** Reads where the website scan is every 4 seconds until it ends, then what the website says for each question. */
function useSite(sb: SupabaseClient, ws: Workspace) {
  const [site, setSite] = useState(ws.website ?? "");
  const [state, setState] = useState<Site>(site ? "reading" : "none");
  const [found, setFound] = useState<Answers>(NO_ANSWERS);
  useEffect(() => {
    if (state !== "reading") return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = async () => {
      const { data } = await sb.rpc("website_scan_status", { ws: ws.id });
      const status = ((data ?? [])[0] as { status: string } | undefined)?.status;
      if (!live) return;
      if (status === "queued" || status === "running") {
        timer = setTimeout(check, 4_000);
        return;
      }
      // No status can also mean an old scan we no longer keep a record of, so the doc decides.
      const doc = status === "failed" ? null : await sb.from("knowledge_docs").select("body").eq("workspace_id", ws.id).eq("source", "website").limit(1);
      if (!live) return;
      const body = (doc?.data?.[0] as { body: string } | undefined)?.body;
      if (body === undefined) return setState("failed");
      setFound(siteAnswers(body));
      setState("done");
    };
    void check();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [sb, ws.id, state]);

  /** Saves the website. The database starts reading it when the address changes (supabase/012_knowledge.sql). */
  async function read(address: string) {
    const v = cleanWebsite(address);
    if (!v) throw new Error("Enter a web address, like yourbusiness.com.");
    const { error } = v === site ? await sb.rpc("rescan_website", { ws: ws.id }) : await sb.from("workspaces").update({ website: v }).eq("id", ws.id);
    if (error) throw error;
    setSite(v);
    setState("reading");
  }
  return { site, state, found, read };
}

function KnowledgeStart({ sb, ws, onDone }: { sb: SupabaseClient; ws: Workspace; onDone: () => void }) {
  const { site, state, found, read } = useSite(sb, ws);
  const [answers, setAnswers] = useState<Answers>(NO_ANSWERS);
  const [files, setFiles] = useState<string[]>([]);
  const [busy, setBusy] = useState<"" | "site" | "file" | "save">("");
  const [error, setError] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const doc = basicsDoc(ws.name, answers);
  // One button at the bottom, so nothing moves as they type. Until there's something to keep, it skips.
  const started = Boolean(doc) || files.length > 0 || state === "reading" || state === "done";

  /** Runs one thing at a time and shows what went wrong. True when it worked. */
  async function run(what: typeof busy, job: () => Promise<void>) {
    setBusy(what);
    setError("");
    try {
      await job();
      return true;
    } catch (e) {
      setError(message(e));
      return false;
    } finally {
      setBusy("");
    }
  }
  const addFiles = (list: File[]) =>
    run("file", async () => {
      const token = (await sb.auth.getSession()).data.session?.access_token ?? null;
      for (const f of list) {
        await saveToKnowledge(token, ws.id, f);
        setFiles((x) => [...x, f.name]);
      }
    });
  async function save(e: React.FormEvent) {
    e.preventDefault();
    const ok = await run("save", async () => {
      if (!doc) return;
      const { error } = await sb.from("knowledge_docs").insert({ workspace_id: ws.id, ...doc, source: "manual" });
      if (error) throw error;
    });
    if (ok) onDone();
  }

  return (
    <div className="auth kstart-p">
      <div className="auth-card kstart">
        <Mark />
        <h1>Teach your team your business</h1>
        <p className="sub">They read this before every reply, post and quote. You can change it any time in Knowledge.</p>

        <SiteLine site={site} state={state} busy={busy === "site"} editable={can(ws.role, "editSettings")} onRead={(v) => void run("site", () => read(v))} />

        <form onSubmit={save}>
          {QUESTIONS.map((q) => (
            <div className="fld" key={q.key}>
              <label className={label} htmlFor={`ks-${q.key}`}>
                {q.label}
              </label>
              {/* The same height while we read and after, so nothing moves under someone who is typing. */}
              {!q.site.length ? null : state === "reading" ? (
                <div className="ks-found" aria-hidden="true">
                  <i />
                  <i />
                </div>
              ) : state === "done" ? (
                <p className="ks-found" title={found[q.key] || undefined}>
                  {found[q.key] ? `From your website: ${found[q.key]}` : "We didn't find this on your website."}
                </p>
              ) : null}
              <textarea
                id={`ks-${q.key}`}
                className="ta"
                rows={2}
                maxLength={MAX_ANSWER}
                placeholder={state === "done" && found[q.key] ? "Add anything we missed" : q.example}
                value={answers[q.key]}
                onChange={(e) => setAnswers((a) => ({ ...a, [q.key]: e.target.value }))}
              />
            </div>
          ))}

          <div className="ks-files">
            <button type="button" className="btn" onClick={() => fileRef.current?.click()} disabled={busy !== ""}>
              <Icon name="upload" small />
              {busy === "file" ? "Adding..." : "Add a file"}
            </button>
            <span className="hint-s">A price list, menu or FAQ. {UPLOAD_TYPES.join(", ")}, up to 5 MB.</span>
            <input
              ref={fileRef}
              type="file"
              multiple
              className="hidden"
              aria-label="Add a file"
              accept={UPLOAD_TYPES.join(",")}
              onChange={(e) => {
                const list = [...(e.target.files ?? [])];
                e.target.value = "";
                if (list.length) void addFiles(list);
              }}
            />
            {files.length ? (
              <div className="steps" role="status">
                {files.map((f, i) => (
                  <div key={i} className="ok">
                    {f}
                  </div>
                ))}
              </div>
            ) : null}
          </div>

          {error ? <ErrorText>{error}</ErrorText> : null}
          <button type="submit" className={started ? btnPrimary : btnSecondary} disabled={busy !== ""}>
            {busy === "save" ? "Saving..." : doc ? "Save and continue" : started ? "Continue" : "Skip for now"}
          </button>
        </form>
      </div>
    </div>
  );
}

/** The website: a box to add it, or how reading it is going. */
function SiteLine({ site, state, busy, editable, onRead }: { site: string; state: Site; busy: boolean; editable: boolean; onRead: (address: string) => void }) {
  const [value, setValue] = useState(site);
  if (state === "reading" || state === "done")
    return (
      <div className="steps ks-site" role="status">
        <div className={state === "done" ? "ok" : undefined}>{state === "done" ? `We read ${site}. Fill in what's missing.` : `Reading ${site}. It takes about a minute, and you can keep going.`}</div>
      </div>
    );
  if (!editable) return null;
  return (
    <form
      className="fld"
      onSubmit={(e) => {
        e.preventDefault();
        onRead(value);
      }}
    >
      <label className={label} htmlFor="ks-site">
        Your website
      </label>
      <div className="ks-row">
        <input id="ks-site" className={input} inputMode="url" autoCapitalize="none" spellCheck={false} placeholder="yourbusiness.com" value={value} onChange={(e) => setValue(e.target.value)} />
        <button type="submit" className="btn" disabled={busy || !value.trim()}>
          {busy ? "Starting..." : "Read it"}
        </button>
      </div>
      <small>{state === "failed" ? `We couldn't read ${site}. Check the address, or just answer the questions below.` : "We read it for you, so there's less to type."}</small>
    </form>
  );
}
