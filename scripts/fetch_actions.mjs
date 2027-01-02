// Lists what Telos can do in each app on the Integrations page, in scripts/pages/actions.json. Run it by hand after
// scripts/fetch_apps.py, then run scripts/build_solutions.py. Needs COMPOSIO_API_KEY (Composio, Settings, API keys):
//   node --no-warnings scripts/fetch_actions.mjs
//
//   chat apps  Composio's actions, sorted by the app's own rules (kindOf in web/src/lib/composio/actions.ts), so a page
//              never lists one Telos refuses to run.
//   the rest   the triggers and actions of the app's Activepieces piece, which Telos builds automations with.
import { readFileSync, writeFileSync } from "node:fs";
import { cleanActions as clean } from "./action_names.mjs";
import { toolsOf } from "../web/src/lib/composio/actions.ts";
import { ALL_APPS } from "../web/src/lib/composio/catalog.ts";

const here = new URL("./pages/", import.meta.url);
const apps = JSON.parse(readFileSync(new URL("apps.json", here), "utf8"));
const known = new Set(ALL_APPS.map((a) => a.toolkit));
/** How a person signs in to an automation app: on its own page, or with a key, and what its help text says to do. */
const signIn = (auth) => {
  const x = [auth].flat().filter(Boolean);
  if (!x.length) return { by: "none" };
  if (x.some((k) => k.type === "OAUTH2")) return { by: "page" };
  const k = x[0], props = Object.values(k.props ?? {}).filter((f) => f.displayName && f.type !== "MARKDOWN");
  const fields = k.type === "SECRET_TEXT" ? [k.displayName] : k.type === "BASIC_AUTH" ? [k.username?.displayName ?? "Username", k.password?.displayName ?? "Password"] : props.map((f) => f.displayName);
  return { by: "key", fields, help: [k.description, ...props.map((f) => f.description)].filter(Boolean).join("\n") };
};

async function one(a) {
  if (a.beta) return null; // scripts/fetch_catalog.mjs lists those.
  if (a.chat) {
    if (!known.has(a.id)) return null; // LinkedIn, Instagram and TikTok connect through Social accounts.
    const tools = await toolsOf(a.id);
    const pick = (k) => clean(tools.filter((t) => t.kind === k).map((t) => t.name));
    return { read: pick("read"), write: pick("write") };
  }
  const r = await fetch(`https://cloud.activepieces.com/api/v1/pieces/@activepieces/piece-${a.id}`, { signal: AbortSignal.timeout(40_000) });
  if (!r.ok) throw new Error(String(r.status));
  const p = await r.json();
  const names = (o) => clean(Object.values(o ?? {}).map((x) => x.displayName).filter((n) => !/custom api call/i.test(n)));
  return { when: names(p.triggers), do: names(p.actions), about: (p.description ?? "").trim(), auth: signIn(p.auth) };
}

const out = {}, bad = [], left = [...apps];
await Promise.all(Array.from({ length: 10 }, async () => {
  for (let a; (a = left.shift()); ) {
    try {
      const got = await one(a);
      if (got) out[a.id] = got;
    } catch (e) {
      bad.push(`${a.name}: ${e.message}`);
    }
  }
}));
writeFileSync(new URL("actions.json", here), `{\n${apps.filter((a) => out[a.id]).map((a) => `${JSON.stringify(a.id)}: ${JSON.stringify(out[a.id])}`).join(",\n")}\n}\n`);
console.log(Object.keys(out).length, "apps", bad.length ? `\nleft out:\n${bad.join("\n")}` : "");
