// The side panel itself (src/sidepanel.js) in a pretend page: a real document from jsdom, with Chrome and the app faked.
import { JSDOM } from "jsdom";

const html = '<!doctype html><body><div id="app"></div></body>';
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
export { json };

/** A chat stream that sends these events, then ends, or breaks when `broken` is set. */
export function stream(events, { broken = false } = {}) {
  const lines = events.map((e) => new TextEncoder().encode(`${JSON.stringify(e)}\n`));
  return new Response(
    new ReadableStream({
      pull(c) {
        if (lines.length) return c.enqueue(lines.shift());
        if (broken) c.error(new TypeError("network error"));
        else c.close();
      },
    }),
    { status: 200 },
  );
}

/** A promise to settle by hand. */
export function later() {
  let done;
  const promise = new Promise((r) => (done = r));
  return { promise, done };
}

export const WORKSPACES = [
  { id: "w1", name: "Bakery", role: "owner" },
  { id: "w2", name: "Shop", role: "owner" },
];
let n = 0;

/**
 * Opens the panel signed in. `routes` answers calls by the part of the address after /api/, and can be changed while
 * the panel is open. `token` answers the panel's question for a sign-in. `tab`: the page in front, { url, title, text }.
 */
export async function openPanel(routes = {}, { threads = {}, tab = null, token = () => ({ token: "t", app: "https://chat.morningtelos.com" }) } = {}) {
  const { window } = new JSDOM(html, { url: "https://extension.test/", pretendToBeVisual: true });
  const { document } = window;
  document.fonts = { ready: Promise.resolve() };
  window.Element.prototype.scrollTo = () => {};
  const local = { threads };
  const area = (data) => ({
    get: async (keys) => Object.fromEntries(keys.filter((k) => k in data).map((k) => [k, structuredClone(data[k])])),
    set: async (o) => void Object.assign(data, o),
    remove: async (keys) => void keys.forEach((k) => delete data[k]),
  });
  const calls = [];
  const all = {
    "extension/me": () => json({ email: "ana@bakery.test", workspaces: WORKSPACES }),
    "extension/approvals": () => json({ count: 0, approvals: [] }),
    "extension/thread": () => json({ title: "", messages: [] }),
    ...routes,
  };
  Object.assign(globalThis, {
    document,
    Node: window.Node,
    matchMedia: () => ({ matches: true }),
    setInterval: () => 0,
    chrome: {
      runtime: { sendMessage: async (m, reply) => reply(m.type === "token" ? await token() : { ok: true }), getManifest: () => ({ version: "1.0.0" }) },
      storage: { local: area(local), session: area({}), onChanged: { addListener() {} } },
      tabs: { query: async () => (tab ? [{ id: 1, windowId: 1, url: tab.url }] : []), create() {} },
      scripting: { executeScript: async ({ func }) => [{ result: func.name === "peekPage" ? { url: tab.url, password: false } : func.name === "hasReplyBox" ? false : { selection: "", ...tab } }] },
    },
    fetch: async (url, init = {}) => {
      const path = new URL(url).pathname.replace("/api/", "");
      const body = init.body ? JSON.parse(init.body) : null;
      calls.push({ path, url, body });
      return all[path](body, url);
    },
  });
  await import(`../src/sidepanel.js?${++n}`);
  const panel = {
    document,
    routes: all,
    calls,
    sent: () => calls.filter((c) => c.path === "chat").map((c) => c.body),
    text: () => document.getElementById("app").textContent,
    box: () => document.getElementById("box"),
    button: (name) => [...document.querySelectorAll("button")].find((b) => (b.querySelector(".lab") ?? b).textContent.trim() === name || b.getAttribute("aria-label") === name),
    press(name) {
      const b = panel.button(name);
      if (!b) throw new Error(`No "${name}" button in: ${panel.text()}`);
      b.onclick();
    },
    type(words) {
      panel.box().value = words;
      panel.box().oninput({ target: panel.box() });
    },
    /** Waits until the panel looks right. */
    async until(check, what = String(check)) {
      for (let i = 0; i < 300; i++) {
        if (check()) return;
        await new Promise((r) => setTimeout(r, 10));
      }
      throw new Error(`Still waiting for ${what}. The panel says: ${panel.text()}`);
    },
  };
  return panel;
}
