// POST /api/gmail-panel: Google calls it when someone opens the Morning Telos panel in Gmail or presses a button there
// (src/lib/gmailPanel.ts has the cards). Every call is checked twice before anything is read: Google's own token says
// the call came from our add-on, and the person's token says which Google account is open. That account must be the
// Gmail one person connected on the Inbox page, so the panel shows that person's workspace and nothing else.
// Email is read and sent with the access Gmail gives for the open email only. It sends when the person presses Send.
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { trimEmail } from "./emailText.ts";
import {
  answered,
  ASK_SCHEMA,
  askPrompt,
  askSystem,
  blankIn,
  homeCard,
  messageCard,
  noteCard,
  PANEL_MESSAGES as SAY,
  pushed,
  readAnswer,
  readEvent,
  replyCard,
  replyEmail,
  sharedAlready,
  threadMails,
  type HomeRow,
  type MessageView,
  type PanelEvent,
  type PanelLinks,
  type PanelMail,
} from "./gmailPanel.ts";
import { googleKeys, readGoogleToken } from "./googleToken.ts";
import { canReply, newestByThread, type Label } from "./mail.ts";
import { boxOf, mailDeps, type BoxRow } from "./mailServer.ts";
import { composeReply, MailPause } from "./mailSync.ts";
import { MODELS } from "./models.ts";
import type { AskClaude } from "./siteScan.ts";
import { spaceFor } from "./spaces.ts";
import { spaceText } from "./spaceTools.ts";
import { isStaff } from "./staff.ts";
import { spaceDeps } from "./teamTools.ts";
import { can, type Role } from "./workspace.ts";

const GMAIL = "https://gmail.googleapis.com/gmail/v1/users/me";
const GMAIL_TIMEOUT_MS = 10_000;
const MAX_BODY = 20_000;
const MAX_QUESTION = 500;
const MAX_ITEM = 8000;
const HOME_READ = 100;
const ASK_TOKENS = 1000;

export type PanelOpts = { db: SupabaseClient; project: string; links: PanelLinks; staff: string | undefined; log: (m: string) => void; fetch?: typeof fetch; claude?: AskClaude };

const must = <T>(r: { data: T; error: { message: string } | null }, what: string): T => {
  if (r.error) throw new Error(`${what}: ${r.error.message}`);
  return r.data;
};

/** Gmail's API with the access the open email gives. */
async function gmail(e: PanelEvent, o: PanelOpts, path: string, body?: unknown): Promise<unknown> {
  const res = await (o.fetch ?? fetch)(`${GMAIL}/${path}`, {
    method: body ? "POST" : "GET",
    headers: { Authorization: `Bearer ${e.userToken}`, "X-Goog-Gmail-Access-Token": e.gmailToken, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(GMAIL_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Gmail said no to ${path.split("/")[0]} (${res.status}).`);
  return res.json();
}

type Who = { box: BoxRow; role: Role };

/** Whose panel this is, or what to tell them. */
async function whoIs(email: string, o: PanelOpts): Promise<Who | { note: string; button: { label: string; path: string } | null }> {
  const rows = (must(await o.db.from("mailboxes").select("workspace_id, user_id, updated_at").eq("toolkit", "gmail").eq("address", email).order("updated_at", { ascending: false }), "Mailbox wasn't read") ?? []) as { workspace_id: string; user_id: string }[];
  if (!rows.length) return { note: SAY.connect, button: { label: "Open Inbox", path: "/inbox" } };
  if (new Set(rows.map((r) => r.user_id)).size > 1) return { note: SAY.shared, button: null };
  const [{ workspace_id: ws, user_id: user }] = rows;
  if (!isStaff((await o.db.auth.admin.getUserById(user)).data?.user, o.staff)) return { note: SAY.soon, button: null };
  const [box, member] = await Promise.all([boxOf(o.db, ws, user), o.db.from("workspace_members").select("role").eq("workspace_id", ws).eq("user_id", user).maybeSingle()]);
  const role = (must(member, "Role wasn't read") as { role: Role } | null)?.role;
  return box && role ? { box, role } : { note: SAY.connect, button: { label: "Open Inbox", path: "/inbox" } };
}

type Open = { mails: PanelMail[]; last: PanelMail; view: MessageView };

/** The open email's thread, and everything its card shows. */
async function openThread(e: PanelEvent, who: Who, address: string, o: PanelOpts): Promise<Open | null> {
  const { threadId } = (await gmail(e, o, `messages/${encodeURIComponent(e.messageId)}?format=minimal`)) as { threadId?: string };
  if (!threadId) return null;
  const mails = threadMails(await gmail(e, o, `threads/${encodeURIComponent(threadId)}?format=full`), address);
  const last = newestByThread(mails)[0] as PanelMail | undefined;
  if (!last) return null;
  const { workspace_id: ws, id } = who.box;
  const deps = spaceDeps(o.db);
  const [row, spaces] = await Promise.all([o.db.from("mail_threads").select("label, summary").eq("mailbox_id", id).eq("external_id", threadId).maybeSingle(), deps.list(ws)]);
  const person = last.mine ? { name: last.toName, email: last.toEmail } : { name: last.fromName, email: last.fromEmail };
  const space = spaceFor(spaces, person.email);
  return {
    mails,
    last,
    view: {
      person,
      subject: last.subject,
      at: last.at,
      sorted: must(row, "Email wasn't read") as { label: Label; summary: string } | null,
      reply: mails.some((m) => m.draft) ? "draft" : canReply(last) ? "write" : "none",
      view: space ? { space, ...(await deps.open(ws, space.id)) } : null,
      canEdit: can(who.role, "connectInbox") && can(who.role, "editSpaces"),
    },
  };
}

/** One button. Returns what Gmail should draw. */
async function press(e: PanelEvent, t: Open, who: Who, o: PanelOpts) {
  const { workspace_id: ws, user_id: user } = who.box;
  const { view, last, mails } = t;
  const say = (notice: string) => answered(null, notice);
  if (e.act === "open") return answered(messageCard(o.links, view));
  if (!view.canEdit) return say(SAY.viewer);

  if (e.act === "write") {
    if (view.reply !== "write") return say(view.reply === "draft" ? SAY.hasDraft : SAY.noReply);
    const body = await composeReply(mails, who.box.voice, mailDeps(o.db, who.box, o));
    return body ? answered(replyCard(o.links, { to: view.person, body, answers: last.id })) : say(SAY.failed);
  }

  if (e.act === "send" || e.act === "save") {
    const body = (e.forms.body ?? "").trim().slice(0, MAX_BODY);
    if (!body) return say(SAY.empty);
    const blank = blankIn(body);
    if (e.act === "send" && blank) return say(SAY.blank(blank));
    // Pressed twice, answered on the phone, or a new email came in: what's on screen no longer answers the thread.
    if (last.id !== e.params.answers) return say(SAY.moved);
    if (view.reply !== "write") return say(view.reply === "draft" ? SAY.hasDraft : SAY.noReply);
    const raw = replyEmail(last, body);
    if (!raw) return say(SAY.noReply);
    const message = { raw, threadId: last.thread };
    if (e.act === "send") await gmail(e, o, "messages/send", message);
    else await gmail(e, o, "drafts", { message });
    return answered(messageCard(o.links, { ...view, reply: e.act === "send" ? "none" : "draft" }), e.act === "send" ? SAY.sent(last.fromEmail) : SAY.saved);
  }

  if (e.act === "ask") {
    const question = (e.forms.question ?? "").trim().slice(0, MAX_QUESTION);
    if (!question) return say(SAY.ask);
    const d = mailDeps(o.db, who.box, o);
    const system = askSystem({ ...(await d.about()), space: view.view ? spaceText(view.view.space, view.view) : "" });
    const a = await d.ask({ model: MODELS.sonnet, system, user: askPrompt(mails, question, trimEmail), schema: ASK_SCHEMA, maxTokens: ASK_TOKENS });
    const answer = a.stopReason === "refusal" ? "" : readAnswer(a.text);
    return answer ? answered(messageCard(o.links, { ...view, asked: { question, answer } })) : say(SAY.failed);
  }

  const space = view.view?.space;
  if (!space) return say(SAY.failed);
  if (e.act === "todo") {
    must(await o.db.from("space_items").update({ done: true }).eq("id", e.params.id ?? "").eq("workspace_id", ws).eq("space_id", space.id).eq("kind", "todo"), "To-do wasn't saved");
  } else if (!sharedAlready(view, view.view!.items)) {
    // The team sees the subject and the summary, never the email (the Inbox page's rule too).
    const row = { workspace_id: ws, space_id: space.id, kind: "email", title: view.subject || "(No subject)", body: (view.sorted?.summary ?? "").slice(0, MAX_ITEM), who: view.person.name || view.person.email, at: view.at, created_by: user };
    must(await o.db.from("space_items").insert(row), "Email wasn't shared");
  }
  const fresh = await spaceDeps(o.db).open(ws, space.id);
  return answered(messageCard(o.links, { ...view, view: { space, ...fresh } }), e.act === "todo" ? SAY.done : SAY.added(space.name));
}

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function gmailPanel(request: Request, o: PanelOpts): Promise<Response> {
  if (!o.project) return json({ error: "Not found." }, 404);
  const read = async (token: string) => (token ? readGoogleToken(token, await googleKeys(token, o.fetch), Date.now()) : null);
  try {
    // Google signs every call to an add-on as that add-on's project, for this exact address.
    const call = await read(request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "");
    if (call?.aud !== o.links.panel || call.email !== `service-${o.project}@gcp-sa-gsuiteaddons.iam.gserviceaccount.com`) return json({ error: "Not allowed." }, 401);
    const e = readEvent(await request.json().catch(() => null));
    // The person's own token, made for our project's sign-in and no other app's.
    const person = await read(e.userIdToken);
    if (!person?.aud.startsWith(`${o.project}-`)) return json(pushed(noteCard(o.links, SAY.signIn, null)));
    const who = await whoIs(person.email, o);
    if ("note" in who) return json(pushed(noteCard(o.links, who.note, who.button)));
    if (!e.messageId) {
      const rows = must(await o.db.from("mail_threads").select("person_name, person_email, subject, label, draft_state, url").eq("mailbox_id", who.box.id).in("label", ["reply", "waiting"]).order("last_at", { ascending: false }).limit(HOME_READ), "Email wasn't read") as HomeRow[] | null;
      return json(pushed(homeCard(o.links, rows ?? [])));
    }
    const button = Boolean(e.params.do);
    try {
      const t = await openThread(e, who, person.email, o);
      if (!t) return json(button ? answered(null, SAY.failed) : pushed(noteCard(o.links, SAY.failed, null)));
      return json(button ? await press(e, t, who, o) : pushed(messageCard(o.links, t.view)));
    } catch (err) {
      const note = err instanceof MailPause ? err.message : SAY.failed;
      if (!(err instanceof MailPause)) o.log(`The Gmail panel's ${e.act} failed for mailbox ${who.box.id}: ${err instanceof Error ? err.message : String(err)}`);
      return json(button ? answered(null, note) : pushed(noteCard(o.links, note, null)));
    }
  } catch (err) {
    o.log(`The Gmail panel failed: ${err instanceof Error ? err.message : String(err)}`);
    return json({ error: "Try again." }, 500);
  }
}
