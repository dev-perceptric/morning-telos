// The side panel: chat with the team, approvals and settings. It reads the open tab only when the person clicks
// (Use this page, a quick action, Draft a reply, Show Space, Save this page, or a right-click item), never in the background,
// and never a page on the block list or with a password box (src/guard.js, src/page.js). It never clicks, submits
// or sends anything on a page: "Put in reply box" only types the draft into Gmail's box for the person to send.
// Every element is built with textContent, so nothing a page or a reply says can run as HTML.

import { call } from "./api.js";
import { chatBody, inlineParts, plainReply, readLines, splitBlanks } from "./chat.js";
import { CONNECT_PATH, LIMITS, PRIVACY_URL, SHOT_MAX } from "./config.js";
import { hasReplyBox, insertReply, pickReplyAgent, readEmail, readPeople } from "./gmail.js";
import { BLOCK_LINES, blockReason } from "./guard.js";
import { peekPage, readPage } from "./page.js";
import { domainOf, draftMessage, quickMessage, REWRITE, shownText } from "./quick.js";
import { emailUrl, spaceFacts } from "./space.js";
import { AGENTS, byKey, insertMention, mentionMatches, mentionQuery } from "./team.js";

const NEED_CLICK = "Chrome needs a click first. Press the Morning Telos button in the toolbar while on this page, then try again.";
const GMAIL = "https://mail.google.com/";

const S = {
  signedIn: false,
  auth: null,
  me: null,
  ws: null,
  tab: "chat",
  threadId: null,
  items: [],
  status: "",
  busy: false,
  attached: null,
  shotWanted: false,
  shot: null,
  approvals: [],
  line: { text: "", tone: "" },
  gmail: { tabId: null, box: false, open: false },
  space: null,
  mention: { open: false, list: [], at: 0 },
  menu: false,
  draft: "",
};

// ─────────────── talking to the background and the app ───────────────

const ask = (msg) =>
  new Promise((resolve) => {
    chrome.runtime.sendMessage(msg, (r) => resolve(r ?? { error: "Something went wrong. Try again." }));
  });

async function token() {
  const r = await ask({ type: "token" });
  if (r.signedOut) return null;
  if (r.error) throw new Error(r.error);
  return r;
}

/** A call to the app as this browser. A 401 means the session is gone: sign out here too. */
async function api(path, opts = {}) {
  const auth = await token().catch((e) => ({ error: e.message }));
  if (!auth) return signedOut();
  if (auth.error) return { ok: false, error: auth.error };
  S.auth = auth;
  const r = await call(fetch, auth, path, opts);
  if (r.signedOut) return signedOut();
  return r;
}

async function signedOut() {
  await ask({ type: "signout" });
  S.signedIn = false;
  render();
  return { ok: false, error: "Sign in to Morning Telos again." };
}

const say = (text, tone = "") => {
  S.line = { text, tone };
  render();
};

// ─────────────── drawing ───────────────

function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "text") el.textContent = v;
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) el.append(typeof kid === "string" ? document.createTextNode(kid) : kid);
  return el;
}

const SVG = "http://www.w3.org/2000/svg";
function icon(paths) {
  const s = document.createElementNS(SVG, "svg");
  s.setAttribute("viewBox", "0 0 24 24");
  s.setAttribute("class", "ico");
  s.setAttribute("aria-hidden", "true");
  for (const d of paths) {
    const p = document.createElementNS(SVG, "path");
    p.setAttribute("d", d);
    s.append(p);
  }
  return s;
}
// The app's icons (web/src/components/icons.tsx), as paths.
const ICONS = {
  open: ["M14 4h6v6", "M20 4l-9 9", "M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"],
  plus: ["M12 5v14M5 12h14"],
  edit: ["M12 5H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-6", "M18.4 3.6a1.8 1.8 0 0 1 2.5 2.5L13 14l-3.5 1 1-3.5Z"],
  gear: ["M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0", "M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"],
  send: ["M12 19V5M5 12l7-7 7 7"],
  x: ["M6 6l12 12M18 6 6 18"],
  down: ["m7 10 5 5 5-5"],
  tick: ["M5 12.5 10 17.5 19 7"],
  copy: ["M11 9h7a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-7a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2Z", "M5 15V6a2 2 0 0 1 2-2h9"],
  mail: ["M5 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z", "m3.5 6.5 8.5 6.5 8.5-6.5"],
  client: ["M4 21V5a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v16M15 9h4a1 1 0 0 1 1 1v11M2.5 21h19M8 8.5h3M8 12.5h3M8 16.5h3"],
  lines: ["M5 7h14M5 12h14M5 17h8"],
  lead: ["M12.5 8a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0", "M2.5 20a6.5 6.5 0 0 1 13 0M19 8v6M16 11h6"],
  search: ["M18 11a7 7 0 1 1-14 0 7 7 0 0 1 14 0", "m20 20-3.5-3.5"],
  clip: ["m20 11.5-7.8 7.8a5 5 0 0 1-7.1-7.1l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4l7.8-7.8"],
  book: ["M4 5a2 2 0 0 1 2-2h12v16H6a2 2 0 0 0-2 2Z", "M4 19V5M8 7h6"],
};

function logo() {
  const s = document.createElementNS(SVG, "svg");
  s.setAttribute("viewBox", "0 0 28 20");
  const g = document.createElementNS(SVG, "g");
  g.setAttribute("fill", "#D97757");
  for (const [x, y, w, hh] of [[8, 0, 12, 4], [4, 4, 20, 4], [0, 8, 28, 4], [0, 16, 28, 4]]) {
    const r = document.createElementNS(SVG, "rect");
    r.setAttribute("x", x);
    r.setAttribute("y", y);
    r.setAttribute("width", w);
    r.setAttribute("height", hh);
    g.append(r);
  }
  s.append(g);
  return h("span", { class: "logo", "aria-hidden": "true" }, s);
}

/** Text with **bold** and @tags, as text nodes only. */
function richText(text) {
  const out = [];
  for (const part of inlineParts(String(text))) {
    const pieces = part.text.split(/(@(?:Alexander|Midas|Irene|Cleo|Cyrus|Leo|Theseus|Archon)\b)/);
    const nodes = pieces.map((p, i) => (i % 2 ? h("span", { class: "mention", text: p }) : document.createTextNode(p)));
    out.push(part.bold ? h("b", {}, nodes) : nodes);
  }
  return out.flat();
}

const face = (key) => h("img", { class: "av", alt: "", src: `${S.auth?.app ?? ""}/img/agents/${key}-f.webp`, onerror: (e) => e.target.classList.add("gone") });
const appUrl = (path = "") => `${S.auth?.app ?? "https://chat.morningtelos.com"}${path}`;

let drawn = "";

function render() {
  const root = document.getElementById("app");
  const had = document.activeElement?.id;
  const keep = had === "box" ? { start: document.activeElement.selectionStart, end: document.activeElement.selectionEnd } : null;
  const at = document.querySelector(".scroll.chat")?.scrollTop ?? 0;
  root.replaceChildren(S.signedIn ? signedInView() : welcomeView());
  const box = document.getElementById("box");
  if (box && keep) {
    box.focus();
    box.setSelectionRange(keep.start, keep.end);
  } else if (had) document.getElementById(had)?.focus();
  const scroller = document.querySelector(".scroll.chat");
  if (!scroller) return;
  // Something new: show it, a long reply from its first line. Otherwise stay where the person was reading.
  const now = `${S.threadId}:${S.items.length}:${S.status}`;
  scroller.scrollTop = now === drawn ? at : scroller.scrollHeight;
  const last = scroller.querySelector(".msgs")?.lastElementChild;
  if (now !== drawn && last && S.items.at(-1)?.kind === "agent" && !S.status) scroller.scrollTop += Math.min(0, last.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 12);
  drawn = now;
}

/** "in" the first time a thing is drawn, so a redraw never plays its entrance again. */
const once = (o) => (o.seen ? "" : ((o.seen = true), " in"));

function welcomeView() {
  return h(
    "div",
    { class: "welcome" },
    logo(),
    h("h1", { text: "Your AI team, next to every page" }),
    h("p", { text: "Sign in on chat.morningtelos.com. If you are already signed in there, it takes one click. The extension never asks for your password." }),
    h("button", { class: "btn primary full", type: "button", onclick: () => chrome.tabs.create({ url: appUrl(CONNECT_PATH) }) }, "Sign in"),
    S.line.text ? h("p", { class: `line ${S.line.tone}`, text: S.line.text }) : null,
  );
}

function signedInView() {
  const tab = (id, label, extra) =>
    h("button", { type: "button", id: `tab-${id}`, role: "tab", "aria-selected": S.tab === id ? "true" : "false", onclick: () => switchTab(id) }, label, extra ?? null);
  const top = h(
    "div",
    { class: "top" },
    h("div", { class: "tabs", role: "tablist" }, tab("chat", "Chat"), tab("approvals", "Approvals", S.approvals.length ? h("span", { class: "count", text: String(S.approvals.length) }) : null)),
    S.tab === "chat" && S.items.length ? h("button", { type: "button", class: "icon-btn", title: "New chat", "aria-label": "New chat", disabled: S.busy, onclick: newChat }, icon(ICONS.edit)) : null,
    h("a", { class: "icon-btn", href: S.threadId ? appUrl(`/chat/${S.threadId}`) : appUrl("/"), target: "_blank", rel: "noopener", title: "Open in Morning Telos", "aria-label": "Open in Morning Telos" }, icon(ICONS.open)),
    h("button", { type: "button", id: "gear", class: "icon-btn", title: "Settings", "aria-label": "Settings", "aria-pressed": S.tab === "settings" ? "true" : "false", onclick: () => switchTab(S.tab === "settings" ? "chat" : "settings") }, icon(ICONS.gear)),
  );
  return h("div", { class: "view" }, top, S.tab === "approvals" ? approvalsView() : S.tab === "settings" ? settingsView() : chatView());
}

// ─────────────── chat ───────────────

/** What the panel can do with the open page, most useful first. The start screen, the buttons and the + menu share it. */
function actions() {
  const mail = S.gmail.open;
  const list = [
    S.gmail.box && { icon: "mail", label: "Draft a reply", short: "Draft a reply", hint: "Written from the open email, for you to send", run: draftReply, main: !S.items.some((it) => it.draftTab) },
    mail && S.me?.staff && !S.space && { icon: "client", label: "Show Space", short: "Show Space", hint: "Notes, to-dos and your last meeting", run: showSpace, main: !S.gmail.box },
    { icon: "lines", label: mail ? "Summarize this email" : "Summarize this page", short: "Summarize", hint: "The main points in a few lines", run: () => quickAction("summary") },
    { icon: "lead", label: "Save as a lead", short: "Save as a lead", hint: "Midas adds them to your CRM after your OK", run: () => quickAction("lead") },
    !mail && { icon: "search", label: "Check this site", short: "Check this site", hint: "Its Google traffic and best keywords", run: () => quickAction("check") },
    { icon: "clip", label: mail ? "Attach this email" : "Attach this page", short: "Attach", hint: "Then ask your own question about it", run: usePage },
    { icon: "book", label: "Save to Knowledge", short: "Save", hint: "Your team reads it from now on", run: savePage },
  ];
  return list.filter(Boolean);
}

const START = 3;
const actionRow = (a) =>
  h("button", { type: "button", class: `act${a.main ? " main" : ""}`, disabled: S.busy, onclick: a.run }, h("span", { class: "tile" }, icon(ICONS[a.icon])), h("span", { class: "grow" }, h("b", { text: a.label }), h("small", { text: a.hint })));

function startView() {
  return h(
    "div",
    { class: "empty" },
    h("div", { class: "faces" }, AGENTS.slice(0, 5).map((a) => face(a.key))),
    h("h2", { text: "What can your team do for you?" }),
    h("p", { text: "Pick one to start, or type @ to ask someone by name." }),
    h("div", { class: "acts" }, actions().slice(0, START).map(actionRow)),
  );
}

function chatView() {
  const list = h("div", { class: "msgs" });
  for (const it of S.items) list.append(itemView(it));
  if (S.status) list.append(h("div", { class: "status", role: "status", text: S.status }));
  // The start screen lists the same actions in full, so the buttons show once it's gone.
  const start = !S.items.length && !S.status && !S.space;
  const quick = start ? null : h("div", { class: "chips" }, actions().slice(0, START).map((a) => h("button", { type: "button", class: `chip${a.main ? " main" : ""}`, title: a.label, disabled: S.busy, onclick: a.run }, a.short)));

  const attach = S.attached
    ? h(
        "div",
        { class: "attach" },
        h(
          "div",
          { class: "grow" },
          h("b", { class: "cut", text: S.attached.title || S.attached.url }),
          h("small", { text: S.attached.kind === "selection" ? "Selected text attached" : S.attached.kind === "email" ? "Email attached" : "Page attached" }),
          S.attached.cut ? h("small", { text: "Long page: only the first part is attached." }) : null,
          S.attached.kind !== "selection"
            ? h(
                "label",
                {},
                h("input", { type: "checkbox", checked: S.shotWanted, onchange: (e) => toggleShot(e.target.checked) }),
                "Add a screenshot",
              )
            : null,
        ),
        h("button", { type: "button", class: "icon-btn", "aria-label": "Remove", title: "Remove", onclick: () => ((S.attached = null), (S.shot = null), (S.shotWanted = false), render()) }, icon(ICONS.x)),
      )
    : null;

  const box = h("textarea", {
    id: "box",
    rows: "1",
    placeholder: "Message your team",
    "aria-label": "Message",
    disabled: S.busy,
    oninput: (e) => {
      S.draft = e.target.value;
      updateMentions(e.target);
    },
    onkeydown: onKey,
  });
  box.value = S.draft;
  const pop = S.mention.open
    ? h(
        "div",
        { class: "mpop", role: "listbox" },
        S.mention.list.map((k, i) =>
          h(
            "button",
            { type: "button", class: i === S.mention.at ? "on" : "", role: "option", onmousedown: (e) => (e.preventDefault(), pickMention(k)) },
            face(k),
            h("span", {}, byKey(k).god, h("small", { text: byKey(k).name })),
          ),
        ),
      )
    : null;
  const menu = S.menu ? h("div", { class: "mpop", id: "menu" }, actions().map((a) => h("button", { type: "button", onclick: () => ((S.menu = false), a.run()) }, icon(ICONS[a.icon]), h("span", {}, a.label, h("small", { text: a.hint }))))) : null;
  const composer = h(
    "div",
    { class: "composer" },
    pop,
    menu,
    box,
    h(
      "div",
      { class: "ctools" },
      h("button", { type: "button", id: "more", class: "icon-btn", title: "More", "aria-label": "More", "aria-expanded": S.menu ? "true" : "false", disabled: S.busy, onclick: () => ((S.menu = !S.menu), render()) }, icon(ICONS.plus)),
      h("small", { class: "cut", text: S.ws?.name ?? "" }),
      h("button", { type: "button", class: "send", "aria-label": "Send", title: "Send", disabled: S.busy, onclick: () => sendTyped() }, icon(ICONS.send)),
    ),
  );
  const chat = S.items.length || S.status ? h("div", { class: "scroll chat" }, list) : start ? h("div", { class: "scroll" }, startView()) : h("div", { class: "grow" });
  return h("div", { class: "view" }, spaceView(), chat, h("div", { class: "dock" }, S.line.text ? h("p", { class: `line ${S.line.tone}`, role: "status", text: S.line.text }) : null, quick, attach, composer));
}

function itemView(it) {
  const come = once(it);
  if (it.kind === "user")
    return h("div", { class: `msg me${come}` }, h("div", { class: "bubble" }, richText(shownText(it.text)), it.page ? h("small", {}, icon(ICONS.clip), h("span", { class: "cut", text: it.page.title || it.page.url })) : null));
  if (it.kind === "note") return h("div", { class: `note${come}`, text: it.text });
  if (it.kind === "approval")
    return h("div", { class: `card row${come}` }, h("div", { class: "grow" }, h("div", { class: "meta", text: "Waiting for your OK" }), h("b", { text: it.title })), h("button", { type: "button", class: "btn", onclick: () => switchTab("approvals") }, "Review"));
  const a = byKey(it.agent);
  if (it.draftTab && !it.error) return draftView(it, a, come);
  return h("div", { class: `msg${it.error ? " err" : ""}${come}` }, face(a.key), h("div", { class: "body" }, h("div", { class: "who" }, a.god, h("span", { text: ` ${a.name}` })), richText(it.text)));
}

/** A reply for Gmail, with any [blank] the person still has to fill in marked. */
function draftView(it, a, come) {
  const parts = splitBlanks(plainReply(it.text));
  const blanks = parts.filter((p) => p.blank);
  return h(
    "article",
    { class: `reply${come}` },
    h("div", { class: "hd" }, face(a.key), `${a.god}'s draft`),
    h("div", { class: "tx" }, parts.map((p) => (p.blank ? h("mark", { class: "blank", text: p.text }) : p.text))),
    blanks.length ? h("p", { class: "warn", text: `Fill in ${blanks[0].text}${blanks.length > 1 ? ` and ${blanks.length - 1} more` : ""} before you send.` }) : null,
    h(
      "div",
      { class: "ft" },
      h("button", { type: "button", class: `btn${it.put ? "" : " primary"}`, onclick: () => putInReplyBox(it) }, it.put ? "Put in again" : "Put in reply box"),
      h("button", { type: "button", class: "btn ghost", onclick: () => copyDraft(it) }, icon(ICONS.copy), "Copy"),
    ),
  );
}

async function copyDraft(it) {
  await navigator.clipboard.writeText(plainReply(it.text)).then(
    () => say("Copied.", "ok"),
    () => say("Couldn't copy that. Select the text and copy it instead.", "bad"),
  );
}

function onKey(e) {
  if (S.mention.open) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const n = S.mention.list.length;
      S.mention.at = (S.mention.at + (e.key === "ArrowDown" ? 1 : n - 1)) % n;
      return render();
    }
    if (e.key === "Enter" || e.key === "Tab") {
      e.preventDefault();
      return pickMention(S.mention.list[S.mention.at]);
    }
    if (e.key === "Escape") {
      S.mention.open = false;
      return render();
    }
  }
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    void sendTyped();
  }
}

function updateMentions(box) {
  const q = mentionQuery(box.value.slice(0, box.selectionStart));
  const list = q === null ? [] : mentionMatches(q);
  const open = list.length > 0;
  if (open !== S.mention.open || list.join() !== S.mention.list.join()) {
    S.mention = { open, list, at: 0 };
    render();
  }
}

function pickMention(key) {
  const box = document.getElementById("box");
  const out = insertMention(box.value, box.selectionStart, key);
  S.draft = out.text;
  S.mention = { open: false, list: [], at: 0 };
  render();
  const b = document.getElementById("box");
  b.focus();
  b.setSelectionRange(out.cursor, out.cursor);
}

function newChat() {
  S.threadId = null;
  S.items = [];
  S.line = { text: "", tone: "" };
  void saveThread();
  render();
}

async function saveThread() {
  if (!S.ws) return;
  const { threads = {} } = await chrome.storage.local.get(["threads"]);
  if (S.threadId) threads[S.ws.id] = S.threadId;
  else delete threads[S.ws.id];
  await chrome.storage.local.set({ threads });
}

async function loadThread() {
  S.items = [];
  const { threads = {} } = await chrome.storage.local.get(["threads"]);
  S.threadId = S.ws ? (threads[S.ws.id] ?? null) : null;
  if (!S.threadId) return;
  const r = await api(`/api/extension/thread?workspaceId=${encodeURIComponent(S.ws.id)}&id=${encodeURIComponent(S.threadId)}`);
  if (!r.ok) {
    S.threadId = null;
    return;
  }
  for (const m of r.data.messages) {
    if (m.role === "user") S.items.push({ kind: "user", text: m.content, page: m.page });
    else if (m.role === "note") S.items.push({ kind: "note", text: m.content.split(":")[0] });
    else {
      S.items.push({ kind: "agent", agent: AGENTS.some((a) => a.key === m.agent) ? m.agent : "chief", text: m.content, error: m.error });
      for (const ap of m.approvals) if (typeof ap?.id === "number") S.items.push({ kind: "approval", id: ap.id, title: String(ap.title ?? "A change") });
    }
  }
}

async function sendTyped() {
  const text = S.draft.trim();
  if (!text) return;
  S.draft = "";
  await send(text, { page: S.attached });
}

/** Sends one message, with the attached page when there is one, and shows the team's replies as they arrive. */
async function send(text, { page = null, draftTab = null } = {}) {
  if (S.busy || !S.ws) return;
  S.busy = true;
  S.line = { text: "", tone: "" };
  // The chat needs the room. One click opens the Space again.
  if (S.space) S.space.open = false;
  S.items.push({ kind: "user", text, page: page ? { url: page.url, title: page.title } : null });
  const screenshot = page && S.shotWanted ? S.shot : null;
  S.attached = null;
  S.shot = null;
  S.shotWanted = false;
  S.status = "Sending";
  render();
  let waiting = [];
  try {
    const auth = await token();
    if (!auth) return void signedOut();
    S.auth = auth;
    const res = await fetch(`${auth.app}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${auth.token}` },
      body: JSON.stringify(chatBody({ workspaceId: S.ws.id, text, threadId: S.threadId, page, screenshot })),
      credentials: "omit",
    }).catch(() => null);
    if (!res) throw new Error("Couldn't reach Morning Telos. Check your connection and try again.");
    if (res.status === 401) return void signedOut();
    if (!res.ok || !res.body) throw new Error((await res.json().catch(() => ({}))).error || "Something went wrong. Try again.");
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    const onEvent = (e) => {
      if (e.type === "thread") {
        S.threadId = e.id;
        void saveThread();
      } else if (e.type === "status") S.status = `${byKey(e.agent).god} is ${String(e.text).toLowerCase()}`;
      else if (e.type === "tool") S.status = `${byKey(e.agent).god}: ${e.text}`;
      else if (e.type === "handoff") S.items.push({ kind: "note", text: `${byKey(e.from).god} handed this to ${byKey(e.to).god}` });
      else if (e.type === "approval") waiting.push({ kind: "approval", id: e.id, title: e.title });
      else if (e.type === "message") {
        S.items.push({ kind: "agent", agent: e.agent, text: e.text, error: Boolean(e.error || e.blocked), draftTab });
        S.items.push(...waiting);
        waiting = [];
        S.status = "";
      }
      render();
    };
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const out = readLines(buffer);
      buffer = out.rest;
      out.events.forEach(onEvent);
    }
    readLines(`${buffer}\n`).events.forEach(onEvent);
  } catch (e) {
    S.line = { text: e instanceof Error ? e.message : "Something went wrong. Try again.", tone: "bad" };
  } finally {
    S.items.push(...waiting);
    S.busy = false;
    S.status = "";
    render();
    void ask({ type: "badge" }).then(loadApprovals);
  }
}

// ─────────────── reading the open tab, on a click ───────────────

const activeTab = async () => (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0] ?? null;

async function run(tabId, func, args = []) {
  const [first] = await chrome.scripting.executeScript({ target: { tabId }, func, args });
  return first?.result;
}

/**
 * Reads the tab the person is on. First only its address and whether it has a password box; the words are read only
 * when both checks pass. Returns { page, tab } or { error }.
 */
async function readTab() {
  const tab = await activeTab();
  if (!tab?.id) return { error: "Open a page first." };
  if (tab.url && blockReason(tab.url)) return { error: BLOCK_LINES[blockReason(tab.url)] };
  let peek;
  try {
    peek = await run(tab.id, peekPage);
  } catch {
    return { error: NEED_CLICK };
  }
  if (!peek) return { error: NEED_CLICK };
  const reason = blockReason(peek.url);
  if (reason) return { error: BLOCK_LINES[reason] };
  if (peek.password) return { error: BLOCK_LINES.password };
  const gmail = peek.url.startsWith(GMAIL);
  let page;
  try {
    page = await run(tab.id, gmail ? readEmail : readPage, [LIMITS]);
  } catch {
    return { error: NEED_CLICK };
  }
  if (!page || page.blocked) return { error: BLOCK_LINES.password };
  if (!page.text && !page.selection) return { error: "This page has no text to attach." };
  return { page: { ...page, kind: gmail ? "email" : "page" }, tab };
}

/** A screenshot of the visible tab, made small enough to send, or null. */
async function screenshot(windowId) {
  const raw = await chrome.tabs.captureVisibleTab(windowId, { format: "jpeg", quality: 80 });
  const img = await createImageBitmap(await (await fetch(raw)).blob());
  for (const [width, quality] of [[1280, 0.7], [1024, 0.55], [800, 0.45]]) {
    const scale = Math.min(1, width / img.width);
    const canvas = new OffscreenCanvas(Math.round(img.width * scale), Math.round(img.height * scale));
    canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await canvas.convertToBlob({ type: "image/jpeg", quality });
    const url = await new Promise((resolve) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.readAsDataURL(blob);
    });
    if (url.length - url.indexOf(",") - 1 <= SHOT_MAX) return url;
  }
  return null;
}

async function usePage() {
  const r = await readTab();
  if (r.error) return say(r.error, "bad");
  S.attached = r.page;
  S.attachedWindow = r.tab.windowId;
  S.shot = null;
  S.shotWanted = false;
  say("");
  document.getElementById("box")?.focus();
}

async function toggleShot(on) {
  S.shotWanted = on;
  if (!on) {
    S.shot = null;
    return render();
  }
  try {
    const tab = await activeTab();
    if (!tab || tab.windowId !== S.attachedWindow) throw new Error("tab");
    S.shot = await screenshot(tab.windowId);
    if (!S.shot) throw new Error("size");
    say("");
  } catch {
    S.shotWanted = false;
    S.shot = null;
    say("Couldn't take a screenshot of this page. Send it without one.", "bad");
  }
}

async function quickAction(id) {
  const r = await readTab();
  if (r.error) return say(r.error, "bad");
  await send(quickMessage(id, r.page), { page: r.page });
}

async function savePage() {
  const r = await readTab();
  if (r.error) return say(r.error, "bad");
  await saveToKnowledge({ title: r.page.title || domainOf(r.page.url), body: r.page.text, sourceUrl: r.page.url });
}

async function saveToKnowledge({ title, body, sourceUrl }) {
  if (!S.ws) return;
  say("Saving to Knowledge");
  const r = await api("/api/knowledge", { method: "POST", body: { workspaceId: S.ws.id, title, body, sourceUrl } });
  say(r.ok ? "Saved to Knowledge. Your team reads it from now on." : r.error, r.ok ? "ok" : "bad");
}

// ─────────────── Gmail ───────────────

async function draftReply() {
  const r = await readTab();
  if (r.error) return say(r.error, "bad");
  if (r.page.kind !== "email") return say("Open the email in Gmail first.", "bad");
  const typed = S.draft.trim();
  const agent = pickReplyAgent(r.page, typed);
  S.draft = "";
  const extra = typed ? `\n\n${typed}` : "";
  await send(`${draftMessage(agent)}${extra}`, { page: r.page, draftTab: r.tab.id });
}

async function putInReplyBox(it) {
  try {
    const out = await run(it.draftTab, insertReply, [plainReply(it.text)]);
    if (out?.ok) it.put = true;
    say(out?.ok ? "Added to the reply box. Read it, then send it yourself." : (out?.error ?? "Open a reply box in Gmail first."), out?.ok ? "ok" : "bad");
  } catch {
    say("Open the Gmail tab with the reply box, then try again.", "bad");
  }
}

/** The client's Space for the open email. Reads who it's with and the subject, on this click. */
async function showSpace() {
  const tab = await activeTab();
  if (!tab?.id || !tab.url?.startsWith(GMAIL)) return say("Open the email in Gmail first.", "bad");
  let mail;
  try {
    if ((await run(tab.id, peekPage))?.password) return say(BLOCK_LINES.password, "bad");
    mail = await run(tab.id, readPeople, [LIMITS]);
  } catch {
    return say(NEED_CLICK, "bad");
  }
  if (!mail) return say("Open the email in Gmail first.", "bad");
  if (!mail.people.length) return say("We couldn't see who this email is with.", "bad");
  say("Looking for the client's Space");
  await loadSpace(mail, emailUrl(tab.url), "open");
}

/** Opens the Space, or does one of its buttons, and draws what comes back. */
async function loadSpace(mail, url, what, todo) {
  const r = await api("/api/extension/space", { method: "POST", body: { workspaceId: S.ws.id, do: what, todo, ...mail } });
  if (!r.ok) return say(r.error, "bad");
  S.space = { mail, url, view: r.data, open: true, seen: what !== "open" };
  say(what === "share" ? `Added to ${r.data.space?.name}. Your team sees the subject and summary, never the email.` : what === "todo" ? "Marked as done." : "", what === "open" ? "" : "ok");
}

function spaceView() {
  if (!S.space) return null;
  const { mail, url, view: v, open } = S.space;
  const act = (what, todo) => (e) => ((e.target.disabled = true), loadSpace(mail, url, what, todo));
  const name = v.person.name || v.person.email;
  const title = v.space?.name ?? name;
  const link = (path, text, more = "ghost") => h("a", { class: `btn ${more}`, href: appUrl(path), target: "_blank", rel: "noopener" }, text);
  const facts = spaceFacts(v);
  const head = h(
    "div",
    { class: "space-h" },
    h(
      "button",
      { type: "button", id: "space", class: "space-t", "aria-expanded": open ? "true" : "false", onclick: () => ((S.space.open = !open), render()) },
      h("span", { class: "mono", "aria-hidden": "true", text: [...title][0]?.toUpperCase() ?? "" }),
      h("span", { class: "grow" }, h("b", { class: "cut", title, text: title }), h("small", { class: "cut", text: [v.space ? name : v.person.email, v.label].filter(Boolean).join(" · ") })),
      icon(ICONS.down),
    ),
    h("button", { type: "button", class: "icon-btn", "aria-label": "Close", title: "Close", onclick: () => ((S.space = null), render()) }, icon(ICONS.x)),
  );
  const body = h(
    "div",
    { class: "space-b" },
    v.space ? (v.summary ? h("p", { text: v.summary }) : null) : h("p", { text: "No Space yet. Make one to keep this client's notes, to-dos and meetings together for your team." }),
    v.todos.length ? h("div", { class: "todos" }, v.todos.map((t) => h("label", { class: "todo" }, h("input", { type: "checkbox", disabled: !v.canEdit, onchange: act("todo", t.id) }), h("span", {}, t.title, t.who ? h("small", { text: t.who }) : null)))) : null,
    facts.length ? h("dl", { class: "facts" }, facts.flatMap((f) => [h("dt", { text: f.label }), h("dd", { text: f.text })])) : null,
  );
  const foot = v.space
    ? h(
        "div",
        { class: "space-f" },
        v.shared ? h("span", { class: "done" }, icon(ICONS.tick), "On the Space") : v.canEdit ? h("button", { type: "button", class: "btn primary", title: "Adds the subject and summary, never the email", onclick: act("share") }, "Add to Space") : null,
        link(`/spaces/${v.space.id}`, "Open Space"),
      )
    : v.canEdit
      ? h("div", { class: "space-f" }, link("/spaces", "Make a Space", "primary"))
      : null;
  const fill = !S.items.length && !S.status;
  return h("section", { class: `space${open ? " open" : ""}${fill ? " fill" : ""}${once(S.space)}`, "aria-label": "Client's Space" }, head, open ? body : null, open ? foot : null);
}

/**
 * While the panel is open and Gmail is the tab in front, look every 2 seconds for an open reply box. Reads nothing
 * else. When Gmail's address moves to another email, the last client's Space closes.
 */
async function watchGmail() {
  if (document.visibilityState !== "visible" || !S.signedIn) return;
  const tab = await activeTab().catch(() => null);
  const open = Boolean(tab?.id && tab.url?.startsWith(GMAIL));
  const box = open && Boolean(await run(tab.id, hasReplyBox).catch(() => false));
  const moved = open && S.space && emailUrl(tab.url) !== S.space.url;
  if (moved) S.space = null;
  if (moved || box !== S.gmail.box || open !== S.gmail.open) {
    S.gmail = { tabId: box ? tab.id : null, box, open };
    if (S.tab === "chat") render();
  }
}

// ─────────────── right-click items ───────────────

async function handlePending() {
  await booting;
  const { pending } = await chrome.storage.session.get(["pending"]);
  if (!pending) return;
  await chrome.storage.session.remove(["pending"]);
  if (Date.now() - pending.at > 120_000) return;
  if (!S.signedIn) return say("Sign in first, then try again.", "bad");
  const reason = blockReason(pending.url);
  if (reason) return say(BLOCK_LINES[reason], "bad");
  let peek = null;
  try {
    peek = await run(pending.tabId, peekPage);
  } catch {
    peek = null;
  }
  if (!peek) return say(NEED_CLICK, "bad");
  if (blockReason(peek.url)) return say(BLOCK_LINES[blockReason(peek.url)], "bad");
  if (peek.password) return say(BLOCK_LINES.password, "bad");
  const page = { kind: "selection", url: peek.url, title: pending.title, text: "", selection: pending.text };
  S.tab = "chat";
  if (pending.kind === "save") return saveToKnowledge({ title: `Selected from ${pending.title || domainOf(peek.url)}`.slice(0, 200), body: pending.text, sourceUrl: peek.url });
  if (pending.kind === "rewrite") return send(REWRITE, { page });
  S.attached = page;
  say("");
  document.getElementById("box")?.focus();
}

// ─────────────── approvals ───────────────

async function loadApprovals() {
  if (!S.ws) return;
  const r = await api(`/api/extension/approvals?workspaceId=${encodeURIComponent(S.ws.id)}`);
  if (r.ok) S.approvals = r.data.approvals;
  render();
}

async function decide(ap, action) {
  const r = await api(`/api/approvals/${ap.id}`, { method: "POST", body: { workspaceId: S.ws.id, action } });
  if (!r.ok) return say(r.error, "bad");
  say(action === "deny" ? "Denied. Nothing was changed." : r.data.status === "failed" ? "Approved, but it didn't work. Open it in Morning Telos to see why." : "Approved and done.", r.data.status === "failed" ? "bad" : "ok");
  await ask({ type: "badge" });
  await loadApprovals();
}

function approvalsView() {
  const list = h("div", {});
  if (!S.approvals.length) list.append(h("div", { class: "empty" }, h("h2", { text: "All caught up" }), h("p", { text: "Nothing is waiting for your OK." })));
  for (const ap of S.approvals) {
    const a = byKey(ap.agent);
    list.append(
      h(
        "div",
        { class: "card" },
        h("div", { class: "msg" }, face(a.key), h("div", { class: "grow" }, h("b", { text: ap.title }), h("div", { class: "meta", text: `From ${a.god}` }))),
        ap.why ? h("p", { class: "why", text: ap.why }) : null,
        h(
          "div",
          { class: "row mt" },
          h("button", { type: "button", class: "btn primary", onclick: (e) => ((e.target.disabled = true), decide(ap, "approve")) }, "Approve"),
          h("button", { type: "button", class: "btn", onclick: (e) => ((e.target.disabled = true), decide(ap, "deny")) }, "Deny"),
          h("a", { class: "btn ghost", href: appUrl(`/approvals/${ap.id}`), target: "_blank", rel: "noopener" }, "Details"),
        ),
      ),
    );
  }
  return h("div", { class: "scroll" }, S.line.text ? h("p", { class: `line ${S.line.tone}`, role: "status", text: S.line.text }) : null, list);
}

// ─────────────── settings ───────────────

function settingsView() {
  const line = (left, right) => h("div", { class: "ln" }, h("span", { class: "grow" }, left), right ?? null);
  const wsPick =
    (S.me?.workspaces ?? []).length > 1
      ? h(
          "select",
          { class: "sel", id: "ws", "aria-label": "Workspace", onchange: (e) => pickWorkspace(e.target.value) },
          S.me.workspaces.map((w) => h("option", { value: w.id, selected: w.id === S.ws?.id, text: w.name })),
        )
      : line(S.ws?.name ?? "");
  const group = (title, ...kids) => h("section", {}, h("h3", { text: title }), kids);
  return h(
    "div",
    { class: "scroll" },
    h(
      "div",
      { class: "set" },
      group("Account", line(S.me?.email ?? "", h("span", { text: S.ws?.role ? S.ws.role[0].toUpperCase() + S.ws.role.slice(1) : "" }))),
      group("Workspace", wsPick),
      group("Shortcut", h("div", { class: "ln" }, h("span", { class: "grow" }, h("kbd", { text: "Alt+Shift+J" })), h("button", { type: "button", class: "btn", onclick: () => chrome.tabs.create({ url: "chrome://extensions/shortcuts" }) }, "Change"))),
      group(
        "Privacy",
        h("p", { class: "hint", text: "The extension reads a page only when you click, never in the background. It never reads pages with a password box, bank pages or Chrome's own pages. It never clicks, submits or sends anything." }),
        h("a", { class: "btn", href: PRIVACY_URL, target: "_blank", rel: "noopener" }, "Read the privacy note"),
      ),
      h("div", { class: "row" }, h("button", { type: "button", class: "btn", onclick: signOut }, "Sign out"), h("span", { class: "hint", text: `Version ${chrome.runtime.getManifest().version}` })),
    ),
  );
}

async function pickWorkspace(id) {
  S.ws = S.me.workspaces.find((w) => w.id === id) ?? S.ws;
  S.space = null;
  await chrome.storage.local.set({ workspaceId: S.ws.id });
  await loadThread();
  await ask({ type: "badge" });
  await loadApprovals();
}

async function signOut() {
  await ask({ type: "signout" });
  Object.assign(S, { signedIn: false, me: null, ws: null, items: [], threadId: null, approvals: [], attached: null, shot: null, space: null, line: { text: "Signed out.", tone: "" } });
  render();
}

function switchTab(id) {
  S.tab = id;
  S.menu = false;
  S.line = { text: "", tone: "" };
  render();
  if (id === "approvals") void loadApprovals();
}

// ─────────────── start ───────────────

let booting = null;

async function boot() {
  const auth = await token().catch(() => null);
  if (!auth) {
    S.signedIn = false;
    return render();
  }
  S.auth = auth;
  const me = await call(fetch, auth, "/api/extension/me");
  if (!me.ok) {
    if (me.signedOut) return void signedOut();
    S.signedIn = false;
    return say(me.error, "bad");
  }
  S.signedIn = true;
  S.me = me.data;
  const { workspaceId } = await chrome.storage.local.get(["workspaceId"]);
  S.ws = S.me.workspaces.find((w) => w.id === workspaceId) ?? S.me.workspaces[0] ?? null;
  if (!S.ws) {
    render();
    return say("You aren't in a workspace yet. Open Morning Telos to set one up.", "bad");
  }
  await chrome.storage.local.set({ workspaceId: S.ws.id });
  await loadThread();
  render();
  void loadApprovals();
  setTimeout(() => void handlePending(), 0);
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.auth && Boolean(changes.auth.newValue) !== Boolean(changes.auth.oldValue)) booting = boot();
  if (area === "session" && changes.pending?.newValue) void handlePending();
});
// The + menu closes on a click anywhere else, or Escape.
const closeMenu = (e) => S.menu && (e.key ? e.key === "Escape" : !e.target.closest("#menu, #more")) && ((S.menu = false), render());
document.addEventListener("click", closeMenu);
document.addEventListener("keydown", closeMenu);
setInterval(() => void watchGmail(), 2000);
render();
booting = boot();
