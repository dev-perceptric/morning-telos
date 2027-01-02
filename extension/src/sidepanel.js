// The side panel: chat with Telos, approvals and settings. It reads the open tab only when the person clicks
// (Use this page, a quick action, Draft a reply, Show Space, Save this page, or a right-click item), never in the background,
// and never a page on the block list or with a password box (src/guard.js, src/page.js). It never clicks, submits
// or sends anything on a page: "Put in reply box" only types the draft into Gmail's box for the person to send.
// Every element is built with textContent, so nothing a page or a reply says can run as HTML.

import { call } from "./api.js";
import { chatBody, Dropped, inlineParts, plainReply, readReply, splitBlanks } from "./chat.js";
import { CONNECT_PATH, LIMITS, PRIVACY_URL, SHOT_MAX } from "./config.js";
import { h, patchKids } from "./draw.js";
import { hasReplyBox, insertReply, readEmail, readPeople } from "./gmail.js";
import { BLOCK_LINES, blockReason } from "./guard.js";
import { peekPage, readPage } from "./page.js";
import { domainOf, DRAFT, quickMessage, REWRITE, shownText } from "./quick.js";
import { emailUrl, spaceFacts } from "./space.js";
import { TELOS } from "./team.js";

const NEED_CLICK = "Chrome needs a click first. Press the Morning Telos button in the toolbar while on this page, then try again.";
const GMAIL = "https://mail.google.com/";

const S = {
  // null until we know
  signedIn: null,
  // Why the panel couldn't open, when it couldn't.
  bootError: "",
  auth: null,
  me: null,
  ws: null,
  tab: "chat",
  threadId: null,
  items: [],
  // What Telos is doing right now: { text }, newest last.
  steps: [],
  busy: false,
  // Buttons at work, by name: "busy" shows a spinner in the button, "done" a tick.
  work: new Map(),
  attached: null,
  shotWanted: false,
  shot: null,
  approvals: [],
  // null while they're being read, then "ok" or "failed"
  approvalsState: null,
  line: { text: "", tone: "" },
  gmail: { tabId: null, box: false, open: false },
  space: null,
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

let quiet = 0;

/** A short message above the composer. Good news leaves by itself; a problem stays until the person has seen it. */
const say = (text, tone = "") => {
  S.line = { text, tone };
  clearTimeout(quiet);
  if (tone === "ok") quiet = setTimeout(() => say(""), 2500 + text.length * 35);
  render();
};

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Runs a button's job while the button shows it: a spinner, then a tick. The job returns false when it didn't work. */
async function work(name, job) {
  if (S.work.has(name)) return;
  S.work.set(name, "busy");
  render();
  const ok = await job().catch(() => false);
  if (ok === false) S.work.delete(name);
  else S.work.set(name, "done");
  render();
  if (ok === false) return;
  await wait(1600);
  S.work.delete(name);
  render();
}

// ─────────────── drawing ───────────────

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
  alert: ["M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0", "M12 8v5M12 16h.01"],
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
  s.setAttribute("viewBox", "10 10 80 80");
  const add = (d, look) => {
    const p = document.createElementNS(SVG, "path");
    for (const [k, v] of Object.entries({ d, ...look })) p.setAttribute(k, v);
    s.append(p);
  };
  add("M10.81 42A40 40 0 0 1 89.19 42Z", { fill: "#d97757" });
  add("M10.01 51H45.5V89.75A40 40 0 0 1 10.01 51ZM89.99 51H54.5V89.75A40 40 0 0 0 89.99 51Z", { fill: "#fcfbf9" });
  return h("span", { class: "logo", "aria-hidden": "true" }, s);
}

/** Text with **bold**, as text nodes only. */
function richText(text) {
  return inlineParts(String(text)).map((part) => (part.bold ? h("b", { text: part.text }) : document.createTextNode(part.text)));
}

let noFace = false;
const face = () => h("img", { class: noFace ? "av gone" : "av", alt: "", src: `${S.auth?.app ?? ""}/img/telos.webp`, onerror: () => ((noFace = true), render()) });
const appUrl = (path = "") => `${S.auth?.app ?? "https://chat.morningtelos.com"}${path}`;

/** A button that shows its own progress. The three faces share one spot, so its width never changes. */
function btn(name, label, job, { cls = "", pic = null, done = "Done", title = null } = {}) {
  const state = S.work.get(name);
  const ok = state === "done";
  return h(
    "button",
    { type: "button", class: `btn ${cls}`, title, "data-state": state, "aria-busy": state === "busy" ? "true" : null, onclick: () => work(name, job) },
    h("span", { class: "lab", "aria-hidden": ok ? "true" : null }, pic ? icon(pic) : null, label),
    h("span", { class: "spin", "aria-hidden": "true" }),
    h("span", { class: "lab ok", "aria-hidden": ok ? null : "true" }, icon(ICONS.tick), done),
  );
}

/** The short messages. The region is always there, so a screen reader hears each one. */
function toasts() {
  const { text, tone } = S.line;
  const pic = tone === "busy" ? h("span", { class: "spin" }) : tone ? icon(tone === "ok" ? ICONS.tick : ICONS.alert) : null;
  const close = tone === "bad" ? h("button", { type: "button", class: "x", "aria-label": "Dismiss", onclick: () => say("") }, icon(ICONS.x)) : null;
  return h("div", { class: "toasts", role: "status" }, text ? h("div", { class: `line ${tone}`, key: S.line, enter: true, exit: "fade" }, pic, h("span", { class: "grow", text }), close) : null);
}

let drawn = "";

function render() {
  const before = document.querySelector(".scroll.chat");
  patchKids(document.getElementById("app"), [S.signedIn ? signedInView() : S.signedIn === null ? bootView() : welcomeView()]);
  // The gray pill behind the open tab slides to it.
  const on = document.querySelector('.tabs [aria-selected="true"]');
  const pill = document.querySelector(".tabs .pill");
  if (pill) pill.style.cssText = on ? `width:${on.offsetWidth}px;transform:translateX(${on.offsetLeft}px)` : `${pill.style.cssText};opacity:0`;
  const scroller = document.querySelector(".scroll.chat");
  if (!scroller) return void (drawn = "");
  // Something new: show it, a long reply from its first line. Otherwise stay where the person was reading.
  const now = `${S.threadId}:${S.items.length}:${S.steps.length}`;
  if (now === drawn) return;
  drawn = now;
  const last = scroller.querySelector(".msgs")?.lastElementChild;
  const start = last && S.items.at(-1)?.kind === "agent" && !S.steps.length ? scroller.scrollTop + last.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 12 : Infinity;
  scroller.scrollTo({ top: Math.min(start, scroller.scrollHeight), behavior: before === scroller && !matchMedia("(prefers-reduced-motion: reduce)").matches ? "smooth" : "instant" });
}

/** Something that didn't load, with a way to try again. */
const failedView = (name, title, text, again) => h("div", { class: "clear", key: `failed:${name}`, enter: true }, h("span", { class: "big bad" }, icon(ICONS.alert)), h("h2", { text: title }), h("p", { text }), btn(`again:${name}`, "Try again", again));

function bootView() {
  if (!S.bootError) return h("div", { class: "boot" }, logo());
  return failedView("boot", "Couldn't load Morning Telos", S.bootError, async () => {
    await (booting = boot());
    return S.signedIn !== null;
  });
}

function welcomeView() {
  return h(
    "div",
    { class: "welcome", enter: true },
    logo(),
    h("h1", { text: "Telos, next to every page" }),
    h("p", { text: "Sign in on chat.morningtelos.com. If you are already signed in there, it takes one click. The extension never asks for your password." }),
    h("button", { class: "btn primary full", type: "button", onclick: () => chrome.tabs.create({ url: appUrl(CONNECT_PATH) }) }, "Sign in"),
    S.line.text ? h("p", { class: `says ${S.line.tone}`, role: "status", text: S.line.text }) : null,
  );
}

function signedInView() {
  const tab = (id, label, extra) =>
    h("button", { type: "button", id: `tab-${id}`, role: "tab", "aria-selected": S.tab === id ? "true" : "false", onclick: () => switchTab(id) }, label, extra ?? null);
  const top = h(
    "div",
    { class: "top" },
    h("div", { class: "tabs", role: "tablist" }, h("i", { class: "pill", "aria-hidden": "true" }), tab("chat", "Chat"), tab("approvals", "Approvals", S.approvals.length ? h("span", { class: "count", key: `count${S.approvals.length}`, enter: true, text: String(S.approvals.length) }) : null)),
    S.tab === "chat" && S.items.length ? h("button", { type: "button", class: "icon-btn", title: "New chat", "aria-label": "New chat", disabled: S.busy, onclick: newChat }, icon(ICONS.edit)) : null,
    h("a", { class: "icon-btn", href: S.threadId ? appUrl(`/chat/${S.threadId}`) : appUrl("/"), target: "_blank", rel: "noopener", title: "Open in Morning Telos", "aria-label": "Open in Morning Telos" }, icon(ICONS.open)),
    h("button", { type: "button", id: "gear", class: "icon-btn", title: "Settings", "aria-label": "Settings", "aria-pressed": S.tab === "settings" ? "true" : "false", onclick: () => switchTab(S.tab === "settings" ? "chat" : "settings") }, icon(ICONS.gear)),
  );
  return h("div", { class: "view", enter: true }, top, S.tab === "approvals" ? approvalsView() : S.tab === "settings" ? settingsView() : chatView(), S.tab === "chat" ? null : toasts());
}

// ─────────────── chat ───────────────

/** What the panel can do with the open page, most useful first. The start screen, the buttons and the + menu share it. */
function actions() {
  const mail = S.gmail.open;
  const list = [
    S.gmail.box && { icon: "mail", label: "Draft a reply", short: "Draft a reply", hint: "Written from the open email, for you to send", run: draftReply, main: !S.items.some((it) => it.draftTab) },
    mail && S.me?.staff && !S.space && { icon: "client", label: "Show Space", short: "Show Space", hint: "Notes, to-dos and your last meeting", run: showSpace, main: !S.gmail.box },
    { icon: "lines", label: mail ? "Summarize this email" : "Summarize this page", short: "Summarize", hint: "The main points in a few lines", run: () => quickAction("summary") },
    { icon: "lead", label: "Save as a lead", short: "Save as a lead", hint: "Added to your CRM after your approval", run: () => quickAction("lead") },
    !mail && { icon: "search", label: "Check this site", short: "Check this site", hint: "Its Google traffic and best keywords", run: () => quickAction("check") },
    { icon: "clip", label: mail ? "Attach this email" : "Attach this page", short: "Attach", hint: "Then ask your own question about it", run: usePage },
    { icon: "book", label: "Save to Knowledge", short: "Save", hint: "Telos reads it from now on", run: savePage },
  ];
  return list.filter(Boolean);
}

const START = 3;
const actionRow = (a) =>
  h("button", { type: "button", class: `act${a.main ? " main" : ""}`, key: a.short, enter: true, disabled: S.busy, onclick: a.run }, h("span", { class: "tile" }, icon(ICONS[a.icon])), h("span", { class: "grow" }, h("b", { text: a.label }), h("small", { text: a.hint })));

function startView() {
  return h(
    "div",
    { class: "empty", key: "start", enter: true },
    h("div", { class: "faces" }, face()),
    h("h2", { text: "What can I take off your plate?" }),
    h("p", { text: "Pick one to start, or ask me anything." }),
    h("div", { class: "acts" }, actions().slice(0, START).map(actionRow)),
  );
}

function chatView() {
  const list = h("div", { class: "msgs" });
  for (const it of S.items) list.append(itemView(it));
  if (S.steps.length) list.append(stepsView());
  // The start screen lists the same actions in full, so the buttons show once it's gone.
  const start = !S.items.length && !S.steps.length && !S.space;
  const quick = start ? null : h("div", { class: "chips" }, actions().slice(0, START).map((a) => h("button", { type: "button", class: `chip${a.main ? " main" : ""}`, key: a.short, enter: true, title: a.label, disabled: S.busy, onclick: a.run }, a.short)));

  const attach = S.attached
    ? h(
        "div",
        { class: "attach", key: S.attached, enter: true, exit: "fold" },
        S.shot ? h("img", { class: "shot", enter: true, alt: "The screenshot", src: S.shot }) : null,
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
    placeholder: "Message Telos",
    "aria-label": "Message",
    oninput: (e) => {
      S.draft = e.target.value;
      render();
    },
    onkeydown: onKey,
  });
  box.value = S.draft;
  const menu = S.menu ? h("div", { class: "mpop", id: "menu", key: "menu", enter: true, exit: "fade" }, actions().map((a) => h("button", { type: "button", onclick: () => ((S.menu = false), a.run()) }, icon(ICONS[a.icon]), h("span", {}, a.label, h("small", { text: a.hint }))))) : null;
  const composer = h(
    "div",
    { class: "composer" },
    menu,
    box,
    h(
      "div",
      { class: "ctools" },
      h("button", { type: "button", id: "more", class: "icon-btn", title: "More", "aria-label": "More", "aria-expanded": S.menu ? "true" : "false", disabled: S.busy, onclick: () => ((S.menu = !S.menu), render()) }, icon(ICONS.plus)),
      h("small", { class: "cut", text: S.ws?.name ?? "" }),
      h("button", { type: "button", class: "send", "aria-label": S.busy ? "Working" : "Send", title: S.busy ? "Working" : "Send", "data-state": S.busy ? "busy" : null, disabled: S.busy || !S.draft.trim(), onclick: () => sendTyped() }, icon(ICONS.send), h("span", { class: "spin", "aria-hidden": "true" })),
    ),
  );
  const chat = start ? h("div", { class: "scroll", key: "start" }, startView()) : S.items.length || S.steps.length ? h("div", { class: "scroll chat", key: "chat", enter: true }, list) : h("div", { class: "grow", key: "room" });
  return h("div", { class: "view", key: "chat-tab" }, spaceView(), chat, h("div", { class: "dock" }, toasts(), quick, attach, composer));
}

/** Telos at work: what's done with a tick, and what's happening now. */
function stepsView() {
  const now = S.steps.at(-1);
  return h(
    "div",
    { class: "steps", key: "steps", enter: true, role: "status" },
    h("span", { class: "orb" }, face()),
    h("ol", {}, S.steps.slice(-4).map((st) => h("li", { key: st, enter: true, "aria-current": st === now ? "step" : null }, icon(ICONS.tick), h("span", { text: st.text })))),
  );
}

/** Each message keeps its own element, so only a new one moves in. */
function itemView(it) {
  const el = drawItem(it);
  return Object.assign(el, { key: it, enter: true });
}

function drawItem(it) {
  if (it.kind === "user")
    return h("div", { class: "msg me" }, h("div", { class: "bubble" }, richText(shownText(it.text)), it.page ? h("small", {}, icon(ICONS.clip), h("span", { class: "cut", text: it.page.title || it.page.url })) : null));
  if (it.kind === "note") return h("div", { class: "note", text: it.text });
  if (it.kind === "approval")
    return h("div", { class: "card row" }, h("div", { class: "grow" }, h("div", { class: "meta", text: "Waiting for your approval" }), h("b", { text: it.title })), h("button", { type: "button", class: "btn", onclick: () => switchTab("approvals") }, "Review"));
  if (it.kind === "failed") return failedView("chat", "Couldn't load this chat", "Your messages are safe. Check your connection and try again.", loadThread);
  if (it.kind === "dropped")
    return h("div", { class: "card row" }, h("div", { class: "grow", text: "The connection dropped before Telos finished." }), h("button", { type: "button", class: "btn", disabled: S.busy, onclick: () => send("", { draftTab: it.draftTab, again: true }) }, "Retry"));
  if (it.draftTab && !it.error) return draftView(it);
  return h("div", { class: `msg${it.error ? " err" : ""}` }, face(), h("div", { class: "body" }, h("div", { class: "who" }, TELOS.god), richText(it.text)));
}

/** A reply for Gmail, with any [blank] the person still has to fill in marked. */
function draftView(it) {
  const parts = splitBlanks(plainReply(it.text));
  const blanks = parts.filter((p) => p.blank);
  const n = S.items.indexOf(it);
  return h(
    "article",
    { class: "reply" },
    h("div", { class: "hd" }, face(), `${TELOS.god}'s draft`),
    h("div", { class: "tx" }, parts.map((p) => (p.blank ? h("mark", { class: "blank", text: p.text }) : p.text))),
    h("p", { class: blanks.length ? "warn" : "warn calm", text: blanks.length ? `Fill in ${blanks[0].text}${blanks.length > 1 ? ` and ${blanks.length - 1} more` : ""} before you send.` : "Read it over before you send." }),
    h(
      "div",
      { class: "ft" },
      btn(`put:${n}`, "Put in reply box", () => putInReplyBox(it), { cls: it.put && !S.work.has(`put:${n}`) ? "" : "primary", done: "Added" }),
      btn(`copy:${n}`, "Copy", () => copyDraft(it), { cls: "ghost", pic: ICONS.copy, done: "Copied" }),
    ),
  );
}

async function copyDraft(it) {
  try {
    await navigator.clipboard.writeText(plainReply(it.text));
  } catch {
    say("Couldn't copy that. Select the text and copy it instead.", "bad");
    return false;
  }
}

function onKey(e) {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    void sendTyped();
  }
}

function newChat() {
  S.threadId = null;
  S.items = [];
  S.work.clear();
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

const toItems = (messages) =>
  messages.flatMap((m) => {
    if (m.role === "user") return [{ kind: "user", text: m.content, page: m.page }];
    if (m.role === "note") return [{ kind: "note", text: m.content.split(":")[0] }];
    const approvals = m.approvals.filter((ap) => typeof ap?.id === "number").map((ap) => ({ kind: "approval", id: ap.id, title: String(ap.title ?? "A change") }));
    return [{ kind: "agent", text: m.content, error: m.error, stopped: m.stopped }, ...approvals];
  });

const savedThread = () => api(`/api/extension/thread?workspaceId=${encodeURIComponent(S.ws.id)}&id=${encodeURIComponent(S.threadId)}`);

/** Opens the workspace's last chat. Sending waits until it's here, so two chats never mix. False when it didn't load. */
async function loadThread() {
  S.busy = true;
  S.items = [];
  S.threadId = null;
  render();
  try {
    const { threads = {} } = await chrome.storage.local.get(["threads"]);
    S.threadId = S.ws ? (threads[S.ws.id] ?? null) : null;
    if (!S.threadId) return true;
    const r = await savedThread();
    if (r.status === 404) S.threadId = null;
    else S.items = r.ok ? toItems(r.data.messages) : [{ kind: "failed" }];
    return r.ok || r.status === 404;
  } finally {
    S.busy = false;
    render();
  }
}

/** Puts what the app saved after the person's last message in the chat. True when it's a whole answer. */
async function showSavedAnswer(draftTab) {
  const r = await savedThread();
  const after = (items) => items.findLastIndex((it) => it.kind === "user") + 1;
  const saved = r.ok ? toItems(r.data.messages) : [];
  const answer = saved.slice(after(saved));
  const last = answer.findLast((it) => it.kind === "agent");
  if (!last) return false;
  for (const it of answer) if (it.kind === "agent" && !it.stopped) it.draftTab = draftTab;
  S.items = [...S.items.slice(0, after(S.items)), ...answer];
  return !last.stopped && !last.error;
}

async function sendTyped() {
  const text = S.draft.trim();
  if (!text) return;
  await send(text, { page: S.attached, back: { text, page: S.attached } });
}

/**
 * Sends one message, with the attached page when there is one, and shows Telos's replies as they arrive.
 * back: what goes back in the box when the message didn't go. again: answers the last message again.
 */
async function send(text, { page = null, draftTab = null, back = null, again = false } = {}) {
  if (S.busy || !S.ws) return;
  S.busy = true;
  S.line = { text: "", tone: "" };
  // The chat needs the room. One click opens the Space again.
  if (S.space) S.space.open = false;
  S.items = S.items.filter((it) => it.kind !== "dropped");
  const mine = { kind: "user", text, page: page ? { url: page.url, title: page.title } : null };
  const screenshot = page && S.shotWanted ? S.shot : null;
  if (!again) {
    S.items.push(mine);
    if (back?.text) S.draft = "";
    S.attached = null;
    S.shot = null;
    S.shotWanted = false;
  }
  const putBack = () => {
    S.items = S.items.filter((it) => it !== mine);
    if (!back) return;
    S.draft = [back.text, S.draft].filter(Boolean).join("\n");
    if (!back.page || S.attached) return;
    S.attached = back.page;
    S.shot = screenshot;
    S.shotWanted = Boolean(screenshot);
  };
  const step = (t) => {
    if (S.steps.at(-1)?.text !== t) S.steps.push({ text: t });
  };
  S.steps = [{ text: "Sending", first: true }];
  render();
  let waiting = [];
  // The reply so far, kept when the line drops.
  let part = "";
  try {
    // The app may have finished after the line dropped. Then there's nothing to ask again.
    if (again && (await showSavedAnswer(draftTab))) return;
    const auth = await token();
    if (!auth) {
      if (!again) putBack();
      return void signedOut();
    }
    S.auth = auth;
    const res = await fetch(`${auth.app}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${auth.token}` },
      body: JSON.stringify(chatBody({ workspaceId: S.ws.id, text, threadId: S.threadId, page, screenshot, again })),
      credentials: "omit",
    }).catch(() => null);
    if (!res) throw new Error("Couldn't reach Morning Telos. Check your connection and try again.");
    if (res.status === 401) {
      if (!again) putBack();
      return void signedOut();
    }
    if (!res.ok || !res.body) throw new Error((await res.json().catch(() => ({}))).error || "Something went wrong. Try again.");
    const onEvent = (e) => {
      if (e.type === "thread") {
        S.threadId = e.id;
        void saveThread();
        // A new answer takes the place of the part that was cut off.
        if (again) S.items = S.items.slice(0, S.items.findLastIndex((it) => it.kind === "user") + 1);
        return;
      }
      if (S.steps[0]?.first && ["status", "tool"].includes(e.type)) S.steps = [];
      if (e.type === "status") step(`${TELOS.god} is ${String(e.text).toLowerCase()}`);
      else if (e.type === "tool") step(String(e.text));
      else if (e.type === "delta") part = e.start ? String(e.text) : part + e.text;
      else if (e.type === "approval") waiting.push({ kind: "approval", id: e.id, title: e.title });
      else if (e.type === "message") {
        S.items.push({ kind: "agent", text: e.text, error: Boolean(e.error || e.blocked), draftTab });
        S.items.push(...waiting);
        waiting = [];
        part = "";
        S.steps = [];
      }
      if (e.type !== "delta") render();
    };
    await readReply(res.body.getReader(), onEvent);
  } catch (e) {
    // Signed out meanwhile.
    if (!S.ws) return;
    if (e instanceof Dropped && S.threadId) {
      if (part.trim()) S.items.push({ kind: "agent", text: part, error: false });
      S.items.push(...waiting);
      waiting = [];
      if (!(await showSavedAnswer(draftTab))) S.items.push({ kind: "dropped", draftTab });
    } else {
      if (again) S.items.push({ kind: "dropped", draftTab });
      else putBack();
      S.line = { text: e instanceof Dropped ? "The connection dropped. Try again." : e instanceof Error ? e.message : "Something went wrong. Try again.", tone: "bad" };
    }
  } finally {
    S.items.push(...waiting);
    S.busy = false;
    S.steps = [];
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
  say("Saving to Knowledge", "busy");
  const r = await api("/api/knowledge", { method: "POST", body: { workspaceId: S.ws.id, title, body, sourceUrl } });
  say(r.ok ? "Saved to Knowledge. Telos reads it from now on." : r.error, r.ok ? "ok" : "bad");
}

// ─────────────── Gmail ───────────────

async function draftReply() {
  const r = await readTab();
  if (r.error) return say(r.error, "bad");
  if (r.page.kind !== "email") return say("Open the email in Gmail first.", "bad");
  const typed = S.draft.trim();
  const extra = typed ? `\n\n${typed}` : "";
  await send(`${DRAFT}${extra}`, { page: r.page, draftTab: r.tab.id, back: { text: typed } });
}

async function putInReplyBox(it) {
  let out;
  try {
    out = await run(it.draftTab, insertReply, [plainReply(it.text)]);
  } catch {
    out = { error: "Open the Gmail tab with the reply box, then try again." };
  }
  // The tick on the button and the glow in Gmail say it worked. Only a problem needs words.
  if (!out?.ok) {
    say(out?.error ?? "Open a reply box in Gmail first.", "bad");
    return false;
  }
  it.put = true;
  if (S.line.text) say("");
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
  // The card opens at once with the name we know, and fills in when the answer comes.
  S.line = { text: "", tone: "" };
  S.space = { mail, url: emailUrl(tab.url), view: null, open: true, ticked: new Set(), done: new Set() };
  render();
  await loadSpace("open");
}

/** Opens the Space, or does one of its buttons, and draws what comes back. False when it didn't work. */
async function loadSpace(what, todo) {
  const sp = S.space;
  // A ticked to-do stays for a moment, so the person sees it's done before it goes.
  const [r] = await Promise.all([api("/api/extension/space", { method: "POST", body: { workspaceId: S.ws.id, do: what, todo, ...sp.mail } }), what === "todo" ? wait(500) : null]);
  sp.ticked.delete(todo);
  if (!r.ok) {
    if (!sp.view && S.space === sp) S.space = null;
    say(r.error, "bad");
    return false;
  }
  if (what === "todo") sp.done.add(todo);
  sp.view = r.data;
  if (what === "share") say(`Added to ${r.data.space?.name}. Your team sees the subject and summary, never the email.`, "ok");
  else render();
}

function spaceView() {
  if (!S.space) return null;
  const { mail, view: v, open, ticked, done } = S.space;
  const who = v?.person ?? mail.people[0];
  const name = who.name || who.email;
  const title = v?.space?.name ?? name;
  const todos = v?.todos.filter((t) => !done.has(t.id)) ?? [];
  const count = todos.length ? `${todos.length} to-do${todos.length > 1 ? "s" : ""}` : "";
  const toggle = () => ((S.space.open = !open), render());
  const head = h(
    "div",
    { class: "space-h" },
    h(
      "button",
      { type: "button", id: "space", class: "space-t", "aria-expanded": open ? "true" : "false", onclick: toggle },
      h("span", { class: "mono", "aria-hidden": "true", text: [...title][0]?.toUpperCase() ?? "" }),
      h("span", { class: "grow" }, h("b", { class: "cut", title, text: title }), h("small", { class: "cut", text: v ? [v.space ? name : who.email, v.label, count].filter(Boolean).join(" · ") : "Looking for their Space" })),
      icon(ICONS.down),
    ),
    h("button", { type: "button", class: "icon-btn", "aria-label": "Close", title: "Close", onclick: () => ((S.space = null), render()) }, icon(ICONS.x)),
  );
  const fill = !S.items.length && !S.steps.length;
  return h(
    "section",
    { class: `space${open ? " open" : ""}${fill ? " fill" : ""}`, key: S.space.url, enter: true, exit: "fold", "aria-label": "Client's Space", "aria-busy": v ? null : "true" },
    head,
    h("div", { class: "fold", inert: !open }, v ? spaceBody(v, todos, ticked, done.size > 0) : h("div", { class: "fold-in", key: "sk" }, h("div", { class: "space-b" }, h("i", { class: "sk" }), h("i", { class: "sk short" }), h("i", { class: "sk block" }), h("i", { class: "sk" }), h("i", { class: "sk short" })))),
  );
}

function spaceBody(v, todos, ticked, didSome) {
  const link = (path, text, more = "ghost") => h("a", { class: `btn ${more}`, href: appUrl(path), target: "_blank", rel: "noopener" }, text);
  const facts = spaceFacts(v);
  const tick = (t) => () => (ticked.add(t.id), render(), loadSpace("todo", t.id));
  const row = (t) =>
    h(
      "label",
      { class: "todo", key: `todo${t.id}`, exit: "fold" },
      h("input", { type: "checkbox", checked: ticked.has(t.id), disabled: !v.canEdit || ticked.has(t.id), onchange: tick(t) }),
      h("span", {}, h("span", { class: "strike", text: t.title }), t.who ? h("small", { text: t.who }) : null),
    );
  const body = h(
    "div",
    { class: "space-b" },
    v.space ? (v.summary ? h("p", { text: v.summary }) : null) : h("p", { text: "No Space yet. Make one to keep this client's notes, to-dos and meetings together for your team." }),
    todos.length ? h("div", { class: "todos" }, todos.map(row)) : didSome ? h("div", { class: "done", key: "all", enter: true }, icon(ICONS.tick), "All to-dos done") : null,
    facts.length ? h("dl", { class: "facts" }, facts.flatMap((f) => [h("dt", { text: f.label }), h("dd", { text: f.text })])) : null,
  );
  const foot = v.space
    ? h(
        "div",
        { class: "space-f" },
        v.shared
          ? h("span", { class: "done", key: "shared", enter: true }, icon(ICONS.tick), "On the Space")
          : v.canEdit
            ? btn("share", "Add to Space", () => loadSpace("share"), { cls: "primary", done: "Added", title: "Adds the subject and summary, never the email" })
            : null,
        link(`/spaces/${v.space.id}`, "Open Space"),
      )
    : v.canEdit
      ? h("div", { class: "space-f" }, link("/spaces", "Make a Space", "primary"))
      : null;
  return h("div", { class: "fold-in", key: "space", enter: true }, body, foot);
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
  // Not open yet. What was picked waits for Try again.
  if (S.signedIn === null) return;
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
  if (pending.kind === "rewrite") return send(REWRITE, { page, back: { text: "", page } });
  S.attached = page;
  say("");
  document.getElementById("box")?.focus();
}

// ─────────────── approvals ───────────────

async function loadApprovals() {
  if (!S.ws) return;
  const ws = S.ws.id;
  const r = await api(`/api/extension/approvals?workspaceId=${encodeURIComponent(ws)}`);
  if (S.ws?.id !== ws) return;
  if (r.ok) S.approvals = r.data.approvals;
  S.approvalsState = r.ok ? "ok" : "failed";
  render();
  return r.ok;
}

async function decide(ap, action) {
  const r = await api(`/api/approvals/${ap.id}`, { method: "POST", body: { workspaceId: S.ws.id, action } });
  if (!r.ok) {
    say(r.error, "bad");
    return false;
  }
  say(action === "deny" ? "Denied. Nothing was changed." : r.data.status === "failed" ? "Approved, but it didn't work. Open it in Morning Telos to see why." : "Approved and done.", r.data.status === "failed" ? "bad" : "ok");
  void ask({ type: "badge" });
  // Let the tick show on the button, then the card folds away.
  void wait(700).then(loadApprovals);
  return r.data.status !== "failed";
}

function approvalsView() {
  const list = h("div", {});
  if (S.approvalsState === "failed" && S.approvals.length) list.append(h("div", { class: "card row" }, h("div", { class: "grow", text: "Couldn't load new approvals." }), btn("again:approvals", "Try again", loadApprovals)));
  else if (S.approvalsState === "failed") list.append(failedView("approvals", "Couldn't load your approvals", "Check your connection and try again.", loadApprovals));
  else if (!S.approvalsState) list.append(h("div", { class: "clear", role: "status" }, h("p", { text: "Loading your approvals" })));
  else if (!S.approvals.length) list.append(h("div", { class: "clear", enter: true }, h("span", { class: "big" }, icon(ICONS.tick)), h("h2", { text: "All caught up" }), h("p", { text: "Nothing is waiting for your approval." })));
  for (const ap of S.approvals) {
    list.append(
      h(
        "div",
        { class: "card", key: `ap${ap.id}`, exit: "fold" },
        h("div", { class: "msg" }, face(), h("div", { class: "grow" }, h("b", { text: ap.title }), h("div", { class: "meta", text: `From ${TELOS.god}` }))),
        ap.why ? h("p", { class: "why", text: ap.why }) : null,
        h(
          "div",
          { class: "row mt", inert: S.work.has(`ap:${ap.id}`) || S.work.has(`no:${ap.id}`) },
          btn(`ap:${ap.id}`, "Approve", () => decide(ap, "approve"), { cls: "primary", done: "Approved" }),
          btn(`no:${ap.id}`, "Deny", () => decide(ap, "deny"), { done: "Denied" }),
          h("a", { class: "btn ghost", href: appUrl(`/approvals/${ap.id}`), target: "_blank", rel: "noopener" }, "Details"),
        ),
      ),
    );
  }
  return h("div", { class: "scroll", key: "approvals-tab" }, list);
}

// ─────────────── settings ───────────────

function settingsView() {
  const line = (left, right) => h("div", { class: "ln" }, h("span", { class: "grow" }, left), right ?? null);
  const wsPick =
    (S.me?.workspaces ?? []).length > 1
      ? h(
          "select",
          { class: "sel", id: "ws", "aria-label": "Workspace", disabled: S.busy, onchange: (e) => pickWorkspace(e.target.value) },
          S.me.workspaces.map((w) => h("option", { value: w.id, selected: w.id === S.ws?.id, text: w.name })),
        )
      : line(S.ws?.name ?? "");
  const group = (title, ...kids) => h("section", {}, h("h3", { text: title }), kids);
  return h(
    "div",
    { class: "scroll", key: "settings-tab" },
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

/** Waits for the reply that's on its way, so it lands in its own workspace's chat. */
async function pickWorkspace(id) {
  if (S.busy) return;
  S.ws = S.me.workspaces.find((w) => w.id === id) ?? S.ws;
  S.space = null;
  S.approvals = [];
  S.approvalsState = null;
  await Promise.all([chrome.storage.local.set({ workspaceId: S.ws.id }), loadThread()]);
  await ask({ type: "badge" });
  await loadApprovals();
}

async function signOut() {
  await ask({ type: "signout" });
  Object.assign(S, { signedIn: false, me: null, ws: null, items: [], threadId: null, approvals: [], approvalsState: null, attached: null, shot: null, space: null, line: { text: "Signed out.", tone: "" } });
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
  const failed = (why) => {
    S.signedIn = null;
    S.bootError = why;
    render();
  };
  let auth;
  try {
    auth = await token();
  } catch (e) {
    return failed(e.message);
  }
  if (!auth) {
    S.signedIn = false;
    return render();
  }
  S.auth = auth;
  const me = await call(fetch, auth, "/api/extension/me");
  if (!me.ok) {
    if (me.signedOut) return void signedOut();
    return failed(me.error);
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
void document.fonts.ready.then(render);
render();
booting = boot();
