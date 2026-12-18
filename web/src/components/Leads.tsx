"use client";

// Midas's Leads tab: the business's leads and open quotes (028_leads.sql), his follow-ups waiting for the person's
// OK, and one drawer to change, close, delete or follow up on a lead. Editors change leads straight in the database
// under its policies. The rules are in src/lib/leads.ts.
import type { SupabaseClient } from "@supabase/supabase-js";
import { useEffect, useState } from "react";
import { emailInputWith } from "@/lib/cards";
import { ago } from "@/lib/home";
import { cleanLead, followupsByEmail, latestReplies, LEAD_COLUMNS, LEAD_MESSAGE_COLUMNS, leadsSummary, LINKEDIN_SEND_COLUMNS, messageAuthor, messageLink, sendStatusText, sendTag, type Lead, type LeadMessage, type LinkedInSend, type Stage } from "@/lib/leads";
import { Face } from "./Chat";
import { Icon } from "./icons";
import { callApi, message } from "./nav";
import type { Workspace } from "./Settings";
import { NetworkMark } from "./Social";
import { Drawer, Empty, ErrorText, Notice } from "./ui";

type Followup = { approvalId: number; to: string; subject: string | null; body: string | null; input: Record<string, unknown> };
const STAGE_WORD: Record<Stage, string> = { open: "Open", won: "Won", lost: "Lost" };
const money = (n: number | null) => (n === null ? "" : `$${n.toLocaleString("en-US", { maximumFractionDigits: 0 })}`);
const initials = (n: string) => n.split(/\s+/).map((p) => p[0] ?? "").join("").slice(0, 2).toUpperCase();
const DAY_MS = 86_400_000;
/** LinkedIn messages the tab loads: the last 30 days. */
const MESSAGE_DAYS = 30;
const MESSAGE_ROWS = 500;
/** A reply this recent shows under "New on LinkedIn". */
const NEW_DAYS = 7;
const NEW_ROWS = 5;
/** The drawer shows a lead's newest messages, this many. */
const THREAD_ROWS = 10;
const LOGO = 26;
/** Midas's LinkedIn invites and messages the tab loads, newest first. */
const SEND_ROWS = 500;
const isNew = (m: Pick<LeadMessage, "sent_at">) => Date.now() - Date.parse(m.sent_at) < NEW_DAYS * DAY_MS;
const dayText = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" });

export function HermesLeads({ sb, ws, editor, onAsk }: { sb: SupabaseClient; ws: Workspace; editor: boolean; onAsk: (text?: string) => void }) {
  const [view, setView] = useState<Stage>("open");
  const [leads, setLeads] = useState<Lead[] | null>(null);
  const [follow, setFollow] = useState<Map<string, Followup[]>>(new Map());
  const [messages, setMessages] = useState<LeadMessage[]>([]);
  const [sends, setSends] = useState<LinkedInSend[]>([]);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [open, setOpen] = useState<{ lead: Lead | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let live = true;
    Promise.all([
      sb.from("leads").select(LEAD_COLUMNS).eq("workspace_id", ws.id).order("next_date", { ascending: true, nullsFirst: false }).order("updated_at", { ascending: false }).limit(500),
      sb.from("approvals").select("id, product, input, status").eq("workspace_id", ws.id).eq("agent", "sales").eq("status", "pending").in("product", ["gmail", "outlook"]).limit(200),
      sb
        .from("lead_messages")
        .select(LEAD_MESSAGE_COLUMNS)
        .eq("workspace_id", ws.id)
        .gte("sent_at", new Date(Date.now() - MESSAGE_DAYS * DAY_MS).toISOString())
        .order("sent_at", { ascending: false })
        .limit(MESSAGE_ROWS),
      sb.from("linkedin_sends").select(LINKEDIN_SEND_COLUMNS).eq("workspace_id", ws.id).order("created_at", { ascending: false }).limit(SEND_ROWS),
    ]).then(([l, a, m, li]) => {
      if (!live) return;
      if (l.error) return setError("We couldn't load Midas's leads. Try again.");
      setError("");
      setLeads(((l.data ?? []) as Lead[]).map((x) => ({ ...x, value: x.value === null ? null : Number(x.value) })));
      setFollow(followupsByEmail((a.data ?? []) as Parameters<typeof followupsByEmail>[0]));
      setMessages((m.data ?? []) as LeadMessage[]);
      setSends((li.data ?? []) as LinkedInSend[]);
    });
    return () => {
      live = false;
    };
  }, [sb, ws.id, version]);

  const all = leads ?? [];
  const list = all.filter((l) => l.stage === view);
  const waitingFor = (l: Lead) => (l.email ? (follow.get(l.email.toLowerCase()) ?? []) : []);
  const waitingCount = [...new Set([...follow.values()].flat().map((f) => f.approvalId))].length;
  const summary = leadsSummary(all, waitingCount);
  const byId = new Map(all.map((l) => [l.id, l]));
  const fresh = latestReplies(messages.filter(isNew)).filter((m) => byId.has(m.lead_id)).slice(0, NEW_ROWS);
  const repliedRecently = new Set(fresh.map((m) => m.lead_id));
  const threadOf = (l: Lead) => messages.filter((m) => m.lead_id === l.id).slice(0, THREAD_ROWS).reverse();
  const sendsOf = (l: Lead) => sends.filter((x) => x.lead_id === l.id);

  async function run(fn: () => PromiseLike<unknown>, done: string) {
    setBusy(true);
    setError("");
    setNote("");
    try {
      const r = (await fn()) as { error?: { message: string } | null } | undefined;
      if (r && r.error) throw new Error(/leads_ws_email_idx/.test(r.error.message) ? "A lead with that email is already on the list." : "That didn't save. Try again.");
      setOpen(null);
      setNote(done);
      setVersion((v) => v + 1);
    } catch (e) {
      setError(message(e));
    }
    setBusy(false);
  }
  const decide = (id: number, action: "approve" | "deny", input?: Record<string, unknown>) => callApi(sb, `/api/approvals/${id}`, { workspaceId: ws.id, action, ...(input ? { input } : {}) });

  return (
    <>
      {summary ? (
        <p className="po-sum">
          <Face agent="sales" size={26} />
          <span>{summary}</span>
        </p>
      ) : null}
      {error ? <ErrorText>{error}</ErrorText> : null}
      {note ? <Notice>{note}</Notice> : null}
      {fresh.length ? (
        <section className="mb-4" aria-label="New on LinkedIn">
          <div className="sh">
            <h2>New on LinkedIn</h2>
          </div>
          <div className="card list">
            {fresh.map((m) => {
              const lead = byId.get(m.lead_id)!;
              const link = messageLink(m, lead);
              return (
                <div key={m.id} className="row flex-wrap">
                  <NetworkMark network="linkedin" size={LOGO} />
                  <button type="button" className="main text-left" onClick={() => setOpen({ lead })}>
                    <b>
                      {lead.name} replied on LinkedIn <span className="tag">LinkedIn</span>
                    </b>
                    <small className="wrap">{m.body}</small>
                  </button>
                  <small>{ago(m.sent_at)}</small>
                  {link ? (
                    <a className="btn sm" href={link} target="_blank" rel="noopener noreferrer">
                      Open on LinkedIn
                    </a>
                  ) : null}
                </div>
              );
            })}
          </div>
        </section>
      ) : null}
      <div className="po-bar">
        <span className="seg" role="radiogroup" aria-label="Show">
          {(["open", "won", "lost"] as const).map((s) => (
            <button key={s} type="button" role="radio" aria-checked={view === s} onClick={() => setView(s)}>
              {STAGE_WORD[s]} <span className="seg-n">{all.filter((l) => l.stage === s).length || ""}</span>
            </button>
          ))}
        </span>
        <span className="flex-1" />
        {editor ? (
          <button type="button" className="btn primary sm" onClick={() => setOpen({ lead: null })}>
            <Icon name="plus" small />
            Add lead
          </button>
        ) : null}
      </div>
      <div className="card list vis">
        {list.map((l) => {
          const w = waitingFor(l).length;
          return (
            <button key={l.id} type="button" className={`row${w ? " wait" : ""}`} onClick={() => setOpen({ lead: l })}>
              <span className="av-i">{initials(l.name)}</span>
              <span className="main">
                <b>
                  {l.name}
                  {l.company ? `, ${l.company}` : ""}
                </b>
                <small>
                  {l.last_contact ? `Last contact ${ago(l.last_contact)}` : "No contact yet"}
                  {l.next_step ? `. Next: ${l.next_step}${l.next_date ? `, ${dayText(l.next_date)}` : ""}` : ""}
                </small>
              </span>
              <span className="goal-r">
                {repliedRecently.has(l.id) ? <span className="tag">Replied on LinkedIn</span> : null}
                {!repliedRecently.has(l.id) && sendTag(sendsOf(l)) ? <span className="tag">{sendTag(sendsOf(l))}</span> : null}
                {w ? <span className="tag clay wt">Follow-up waiting</span> : null}
                {l.value !== null ? <b className="lead-v">{money(l.value)}</b> : null}
              </span>
            </button>
          );
        })}
        {leads && !list.length ? (
          view === "open" ? (
            <Empty title="No open leads">Midas adds every new lead he finds in your inbox. You can add one too.</Empty>
          ) : (
            <Empty title={view === "won" ? "No wins yet" : "Nothing lost"}>{view === "won" ? "Deals you win show up here." : "Deals that didn't happen show up here."}</Empty>
          )
        ) : null}
        {leads === null && !error ? <div className="empty">Loading...</div> : null}
      </div>

      <Drawer open={open !== null} title={open?.lead ? `${open.lead.name}${open.lead.company ? `, ${open.lead.company}` : ""}` : "Add lead"} onClose={() => setOpen(null)}>
        {open ? (
          <LeadDrawer
            key={open.lead?.id ?? "new"}
            lead={open.lead}
            follow={open.lead ? waitingFor(open.lead) : []}
            thread={open.lead ? threadOf(open.lead) : []}
            sends={open.lead ? sendsOf(open.lead) : []}
            editor={editor}
            busy={busy}
            onAsk={() => onAsk(open.lead ? `About ${open.lead.name}${open.lead.company ? ` at ${open.lead.company}` : ""}: ` : undefined)}
            onSave={(f) =>
              run(
                () =>
                  open.lead
                    ? sb.from("leads").update({ ...f, updated_at: new Date().toISOString() }).eq("workspace_id", ws.id).eq("id", open.lead.id)
                    : sb.from("leads").insert({ ...f, workspace_id: ws.id, source: "person" }),
                open.lead ? "Saved." : "Lead added. Midas will follow up.",
              )
            }
            onStage={(stage) => open.lead && run(() => sb.from("leads").update({ stage, updated_at: new Date().toISOString() }).eq("workspace_id", ws.id).eq("id", open.lead!.id), stage === "won" ? "Marked won." : stage === "lost" ? "Marked lost." : "Opened again.")}
            onDelete={() => open.lead && run(() => sb.from("leads").delete().eq("workspace_id", ws.id).eq("id", open.lead!.id), "Lead deleted.")}
            onFollow={(f, action, input) => run(() => decide(f.approvalId, action, input), action === "approve" ? "Follow-up sent." : "Turned down. Nothing was sent.")}
          />
        ) : null}
      </Drawer>
    </>
  );
}

function LeadDrawer({
  lead,
  follow,
  thread,
  sends,
  editor,
  busy,
  onAsk,
  onSave,
  onStage,
  onDelete,
  onFollow,
}: {
  lead: Lead | null;
  follow: Followup[];
  /** The lead's LinkedIn messages, oldest first. */
  thread: LeadMessage[];
  /** Midas's LinkedIn invites and messages to this lead, newest first. */
  sends: LinkedInSend[];
  editor: boolean;
  busy: boolean;
  onAsk: () => void;
  onSave: (f: Record<string, unknown>) => void;
  onStage: (s: Stage) => void;
  onDelete: () => void;
  onFollow: (f: Followup, action: "approve" | "deny", input?: Record<string, unknown>) => void;
}) {
  const [f, setF] = useState({
    name: lead?.name ?? "",
    company: lead?.company ?? "",
    email: lead?.email ?? "",
    linkedin: lead?.linkedin ?? "",
    value: lead?.value === null || lead?.value === undefined ? "" : String(lead.value),
    next_step: lead?.next_step ?? "",
    next_date: lead?.next_date ?? "",
    notes: lead?.notes ?? "",
  });
  const [problem, setProblem] = useState("");
  const [asking, setAsking] = useState(false);
  const first = follow[0] ?? null;
  const [draft, setDraft] = useState(first?.body ?? "");
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const save = () => {
    const c = cleanLead(f);
    if (!c.ok) return setProblem(c.error);
    setProblem("");
    onSave(c.value);
  };

  return (
    <>
      {first ? (
        <div className="dsec">
          <h4>Midas&apos;s follow-up, waiting for your OK</h4>
          <div className="po-f">
            {first.subject ? <p className="hint-s">Subject: {first.subject}</p> : null}
            <textarea aria-label="Follow-up email" value={draft} style={{ minHeight: 140 }} disabled={!editor} onChange={(e) => setDraft(e.target.value)} />
          </div>
          {editor ? (
            <div className="po-foot" style={{ marginTop: 10 }}>
              <button type="button" className="btn primary" disabled={busy || !draft.trim()} onClick={() => onFollow(first, "approve", draft !== first.body ? emailInputWith(first.input, { to: first.to, subject: first.subject ?? "", body: draft }) : undefined)}>
                Approve and send
              </button>
              <button type="button" className="btn" disabled={busy} onClick={() => onFollow(first, "deny")}>
                Don&apos;t send
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
      {editor ? (
        <div className="po-f dsec">
          <div className="row2" style={{ marginTop: 0 }}>
            <div>
              <label htmlFor="l-name">Name</label>
              <input id="l-name" type="text" value={f.name} maxLength={120} onChange={set("name")} />
            </div>
            <div>
              <label htmlFor="l-co">Business</label>
              <input id="l-co" type="text" value={f.company} maxLength={120} onChange={set("company")} />
            </div>
          </div>
          <div className="row2">
            <div>
              <label htmlFor="l-mail">Email</label>
              <input id="l-mail" type="email" value={f.email} maxLength={200} onChange={set("email")} />
            </div>
            <div>
              <label htmlFor="l-val">Deal value</label>
              <input id="l-val" type="text" inputMode="decimal" value={f.value} placeholder="$2,000" onChange={set("value")} />
            </div>
          </div>
          <label htmlFor="l-li" className="mt-3">
            LinkedIn profile
          </label>
          <input id="l-li" type="url" value={f.linkedin} maxLength={300} placeholder="https://www.linkedin.com/in/their-name" onChange={set("linkedin")} />
          <div className="row2">
            <div>
              <label htmlFor="l-next">Next step</label>
              <input id="l-next" type="text" value={f.next_step} maxLength={200} placeholder="Follow up on the quote" onChange={set("next_step")} />
            </div>
            <div>
              <label htmlFor="l-date">When</label>
              <input id="l-date" type="date" value={f.next_date} onChange={set("next_date")} />
            </div>
          </div>
          <label htmlFor="l-notes" className="mt-3">
            Notes
          </label>
          <textarea id="l-notes" value={f.notes} maxLength={4000} style={{ minHeight: 90 }} onChange={set("notes")} />
        </div>
      ) : lead ? (
        <div className="facts dsec">
          <div>
            <small>Deal value</small>
            <b>{money(lead.value) || "Not set"}</b>
          </div>
          <div>
            <small>Next step</small>
            <b>{lead.next_step || "None yet"}</b>
          </div>
          <div>
            <small>Email</small>
            <b className="wrap-any">{lead.email ?? "None"}</b>
          </div>
          {lead.linkedin ? (
            <div>
              <small>LinkedIn</small>
              <a className="link-u wrap-any" href={lead.linkedin} target="_blank" rel="noopener noreferrer">
                {lead.linkedin.replace("https://www.", "")}
              </a>
            </div>
          ) : null}
        </div>
      ) : null}
      {lead && sends.length ? <LinkedInSends sends={sends} /> : null}
      {lead && thread.length ? <LinkedInThread lead={lead} thread={thread} /> : null}
      {problem ? <ErrorText>{problem}</ErrorText> : null}
      <div className="po-foot">
        {editor ? (
          <button type="button" className="btn primary" disabled={busy || !f.name.trim()} onClick={save}>
            {lead ? "Save" : "Add lead"}
          </button>
        ) : null}
        {editor && lead && lead.stage === "open" ? (
          <>
            <button type="button" className="btn" disabled={busy} onClick={() => onStage("won")}>
              Mark won
            </button>
            <button type="button" className="btn" disabled={busy} onClick={() => onStage("lost")}>
              Mark lost
            </button>
          </>
        ) : editor && lead ? (
          <button type="button" className="btn" disabled={busy} onClick={() => onStage("open")}>
            Open again
          </button>
        ) : null}
        {lead ? (
          <button type="button" className="btn" onClick={onAsk}>
            <Icon name="message" small />
            Ask Midas
          </button>
        ) : null}
        <span className="sp" />
        {editor && lead ? (
          asking ? (
            <span className="inline-flex flex-wrap items-center gap-2">
              <button type="button" className="btn sm danger" disabled={busy} onClick={onDelete}>
                Delete lead
              </button>
              <button type="button" className="btn sm" onClick={() => setAsking(false)}>
                Cancel
              </button>
            </span>
          ) : (
            <button type="button" className="icon-btn" aria-label="Delete lead" title="Delete lead" onClick={() => setAsking(true)}>
              <Icon name="trash" />
            </button>
          )
        ) : null}
      </div>
    </>
  );
}

/** A lead's LinkedIn messages in the drawer, oldest first, with a link to the conversation on LinkedIn. */
function LinkedInThread({ lead, thread }: { lead: Lead; thread: LeadMessage[] }) {
  const link = messageLink(thread[thread.length - 1]!, lead);
  return (
    <div className="dsec">
      <h4 className="flex items-center gap-2">
        <NetworkMark network="linkedin" size={LOGO} />
        LinkedIn
      </h4>
      <div className="flex flex-col gap-2">
        {thread.map((m) => (
          <div key={m.id}>
            <small className="hint-s">
              {messageAuthor(m, lead.name, "You")}, {ago(m.sent_at)}
            </small>
            <p className="wrap">{m.body}</p>
          </div>
        ))}
      </div>
      {link ? (
        <a className="btn sm mt-3" href={link} target="_blank" rel="noopener noreferrer">
          Open on LinkedIn
        </a>
      ) : null}
    </div>
  );
}

/** Midas's LinkedIn invites and messages to a lead in the drawer: what each said and how it went. */
function LinkedInSends({ sends }: { sends: LinkedInSend[] }) {
  return (
    <div className="dsec">
      <h4>Midas on LinkedIn</h4>
      <div className="flex flex-col gap-2">
        {sends.map((x) => (
          <div key={x.id}>
            <small className="hint-s">
              {sendStatusText(x)}, {ago(x.sent_at ?? x.created_at)}
            </small>
            {x.body ? <p className="wrap">{x.body}</p> : null}
          </div>
        ))}
      </div>
    </div>
  );
}
