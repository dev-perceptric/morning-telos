// Drawing for the side panel, with no framework. Views build fresh elements with h(), and patch() changes the page to
// match while keeping every element that's still there. So a press, the focus, a scroll or a motion carries on through
// an update, and only things that are really new or really gone get to move (sidepanel.css, [data-new]).
// Text always goes in as text, so nothing a page or a reply says can run as HTML.

/** An element. key: which one it is in a list. enter: it may move when it appears. exit: how it goes ("fold" or "fade"). */
export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  el.on = {};
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el[k] = el.on[k] = v;
    else if (k === "text") el.textContent = v;
    else if (["key", "enter", "exit"].includes(k)) el[k] = v;
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) el.append(kid);
  return el;
}

/** For each new item, which old one it is (its place, or -1 for a new one). Both lists keep their order. */
export function pair(old, next) {
  let from = 0;
  return next.map((k) => {
    const i = old.indexOf(k, from);
    if (i >= 0) from = i + 1;
    return i;
  });
}

const kind = (n) => n.key ?? `${n.nodeName}.${n.getAttribute?.("class")?.split(" ")[0] ?? ""}`;

function patch(el, to) {
  if (el.nodeType === Node.TEXT_NODE) {
    if (el.data !== to.data) el.data = to.data;
    return;
  }
  for (const { name } of [...el.attributes]) if (name !== "data-new" && !to.hasAttribute(name)) el.removeAttribute(name);
  for (const { name, value } of to.attributes) if (el.getAttribute(name) !== value) el.setAttribute(name, value);
  for (const k of Object.keys(el.on ?? {})) if (!to.on?.[k]) el[k] = null;
  Object.assign(el, to.on);
  el.on = to.on;
  el.exit = to.exit;
  patchKids(el, [...to.childNodes]);
  if (el.type === "checkbox") el.checked = to.checked;
  else if (["TEXTAREA", "SELECT"].includes(el.nodeName) && el.value !== to.value) el.value = to.value;
}

/** Makes el hold these children, reusing the ones it has. */
export function patchKids(el, next) {
  const old = [...el.childNodes].filter((n) => !n.leaving);
  const at = pair(old.map(kind), next.map(kind));
  old.forEach((n, i) => at.includes(i) || leave(n));
  let spot = el.firstChild;
  next.forEach((n, i) => {
    while (spot?.leaving) spot = spot.nextSibling;
    if (at[i] < 0) {
      if (n.enter) n.dataset.new = "";
      el.insertBefore(n, spot);
    } else {
      const kept = old[at[i]];
      patch(kept, n);
      spot = kept.nextSibling;
    }
  });
}

const EXIT = {
  fade: () => [{}, { opacity: 0, transform: "translateY(4px)" }],
  fold: (el) => [{ height: `${el.offsetHeight}px` }, { height: 0, opacity: 0, marginTop: 0, marginBottom: 0, paddingTop: 0, paddingBottom: 0 }],
};

function leave(el) {
  if (!el.exit || matchMedia("(prefers-reduced-motion: reduce)").matches) return el.remove();
  el.leaving = true;
  el.inert = true;
  el.style.overflow = "clip";
  el.animate(EXIT[el.exit](el), { duration: el.exit === "fold" ? 240 : 140, easing: "cubic-bezier(.23,1,.32,1)", fill: "forwards" }).onfinish = () => el.remove();
}
