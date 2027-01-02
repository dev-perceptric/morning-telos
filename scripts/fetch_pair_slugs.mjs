// Lists what Telos can use from each app on the pair pages, in scripts/pages/pair_slugs.json: the app's triggers and
// actions in Composio's public docs, without the actions Telos refuses to run (kindOf in web/src/lib/composio/actions.ts).
// scripts/build_pairs.py stops when a job needs one that isn't there. Run it after adding an app to pairs.txt:
//   node --no-warnings scripts/fetch_pair_slugs.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { kindOf, READ, verbOf } from "../web/src/lib/composio/actions.ts";

const here = new URL("./pages/", import.meta.url);
const ids = Object.fromEntries(JSON.parse(readFileSync(new URL("apps.json", here), "utf8")).map((a) => [a.name, a.id]));
// Matches "# Gmail + Slack" at the start of a line, nothing in "lead: Gmail + Slack".
// https://regex101.com/?flavor=javascript&regex=%5E%23%20%28.%2B%3F%29%20%5C%2B%20%28.%2B%29%24&flags=gm&testString=%23%20Gmail%20%2B%20Slack
const names = new Set([...readFileSync(new URL("pairs.txt", here), "utf8").matchAll(/^# (.+?) \+ (.+)$/gm)].flatMap((m) => [m[1], m[2]]));

const out = {};
await Promise.all([...names].map(async (name) => {
  const kit = ids[name];
  const r = await fetch(`https://docs.composio.dev/toolkits/${kit}.md`, { signal: AbortSignal.timeout(60_000) });
  if (!r.ok) throw new Error(`${name}: ${r.status}`);
  const [actions, triggers = ""] = (await r.text()).split("\n## Triggers");
  // Each one is a "### Name" part with "**Slug:** `GMAIL_SEND_EMAIL`" in it. Ones Composio is retiring say so before their inputs.
  const parts = (t) => t.split("\n### ").slice(1).filter((p) => !/deprecated/i.test(p.split("\n#### ")[0])).map((p) => ({ name: p.split("\n")[0], slug: p.match(/\*\*Slug:\*\* `(\w+)`/)?.[1] })).filter((p) => p.slug);
  // The docs leave out Composio's hints, so an action that starts with a reading word counts as marked read-only.
  const runs = (a) => kindOf(kit, { ...a, description: "", tags: READ.has(verbOf(kit, a.slug)) ? ["readOnlyHint"] : [] }).kind !== "blocked";
  const slugs = (list) => [...new Set(list.map((p) => p.slug.replace(`${kit.toUpperCase()}_`, "")))].sort();
  out[name] = { triggers: slugs(parts(triggers)), actions: slugs(parts(actions).filter(runs)) };
}));
writeFileSync(new URL("pair_slugs.json", here), `{\n${Object.keys(out).sort().map((k) => `${JSON.stringify(k)}: ${JSON.stringify(out[k])}`).join(",\n")}\n}\n`);
console.log(Object.entries(out).map(([k, v]) => `${k} ${v.triggers.length}/${v.actions.length}`).join(", "));
