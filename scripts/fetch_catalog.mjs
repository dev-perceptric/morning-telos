// Lists every other app on Composio, so Telos can connect them too: web/src/lib/composio/beta.ts for the app, and
// scripts/pages/beta.json (what each can do) for the website. Run it by hand to pick up new apps, then run
// scripts/fetch_apps.py and scripts/build_solutions.py. Needs no key: it reads Composio's public docs.
//   node --no-warnings scripts/fetch_catalog.mjs [folder that keeps the downloaded pages]
//
// Left out: apps already in catalog.ts and more.ts, Composio's second copy of an app (its name ends in MCP), the
// networks Social accounts posts to, apps with no sign-in (there is nothing to connect), and apps where Telos would
// refuse every action, like password managers.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cleanActions } from "./action_names.mjs";

const root = new URL("../", import.meta.url), lib = new URL("web/src/lib/composio/", root);
const DOCS = "https://docs.composio.dev", dir = process.argv[2] ?? join(tmpdir(), "composio-docs");
mkdirSync(dir, { recursive: true });
/** A docs page, kept in the folder so a second run is quick. */
async function page(path, file) {
  const at = join(dir, file);
  if (existsSync(at)) return readFileSync(at, "utf8");
  for (let i = 0; ; i++) {
    const r = await fetch(`${DOCS}${path}`, { signal: AbortSignal.timeout(60_000) }).catch((e) => ({ ok: false, status: e.message }));
    if (r.ok) {
      const text = await r.text();
      writeFileSync(at, text);
      return text;
    }
    if (i > 3) throw new Error(`${path}: ${r.status}`);
    await new Promise((f) => setTimeout(f, 2000 * (i + 1)));
  }
}

const SOCIAL = ["linkedin", "instagram", "tiktok"];
// Places that keep other accounts' passwords, which Telos never reads.
const VAULT = /password|secrets? manag|credential|vault/i;
// Composio's categories, as the app's groups. The first that fits wins; the words of the description decide the rest.
const GROUPS = [
  ["ai", /^ai |artificial intelligence|^media generation|^transcription|audio & speech/],
  ["crm", /crm|sales|contact|people & contact|company data/], ["support", /customer support/],
  ["books", /account|tax|invoice|proposal/], ["sell", /commerce|payment|fundraising/],
  ["ads", /^ads/], ["marketing", /marketing|newsletter|drip|seo|social|review|url short|email$/],
  ["calendar", /scheduling/], ["meetings", /conferenc|meeting/], ["forms", /forms|event man|education|courses/],
  ["people", /human res|hr talent|time track/], ["chat", /team chat|communication|phone|sms|notification|call track/],
  ["projects", /project|task|productivity|product man|collaboration/], ["files", /document|file|signature|notes|spreadsheet|bookmark/],
  ["design", /design|video|website|app build/], ["data", /analytic|business intel|database|scraping|search|market data|weather|public records/],
  ["code", /developer|server|it operations|security|internet of things/],
];
const WORDS = [
  ["crm", /\bcrm\b|\bleads?\b|\bdeals?\b|prospect|sales/], ["support", /support tickets?|helpdesk|help desk|customer support/], ["books", /invoic|accounting|bookkeep|expense|\btax/],
  ["people", /recruit|payroll|employee|candidates?|hiring|\bhr\b/], ["sell", /store|orders?\b|e-?commerce|payments?|shipping|products? catalog/], ["ads", /\bads?\b campaign|ad accounts?/],
  ["marketing", /marketing|seo\b|campaign|social media|newsletter|brand/], ["meetings", /meeting|transcript|call record/], ["calendar", /booking|appointment|calendar|schedul/], ["forms", /forms?\b|survey|course|event/],
  ["projects", /tasks?\b|project|roadmap|workspace/], ["files", /document|files?\b|notes?\b|knowledge|contract|pdf/], ["design", /design|image|video|slides|presentation|website/],
  ["data", /analytic|dashboard|dataset|market data|research|search|financial data|database/], ["code", /developer|deploy|api\b|code|monitor|infrastructure|docs/], ["ai", /\bai\b|agent|model/],
];
const groupOf = (category, about) => GROUPS.find(([, r]) => r.test(category))?.[0] ?? WORDS.find(([, r]) => r.test(about.toLowerCase()))?.[0] ?? "other";

/** How it signs in: with Composio's own app or one that registers itself (one click), with the owner's key, or with an app of ours we'd have to set up. */
const signIn = (auth, managed) =>
  managed && auth.includes("OAUTH2") ? "click" : auth.includes("DCR_OAUTH") ? "self" : auth.includes("API_KEY") ? "key" : auth.includes("BEARER_TOKEN") ? "bearer" : auth.includes("BASIC") ? "basic" : auth.some((a) => a !== "NO_AUTH") ? "ours" : null;

const flat = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const write = (rows) =>
  writeFileSync(
    new URL("beta.ts", lib),
    `// Every other app on Composio. Written by scripts/fetch_catalog.mjs from Composio's public docs: don't edit it by hand.
// Nobody on our side has tried these one by one, so they carry a Beta label and follow the strictest rules (kindOf in
// actions.ts, and act in appAction.ts). Data only, shared with the browser, so each app is one short line:
// toolkit|name|group|how it signs in (click: Composio's own app, self: an app that registers itself, key, bearer and
// basic: the owner's own key or password on Composio's page, ours: needs an app of ours first).

import type { AppGroup } from "./catalog.ts";
import type { ComposioTool, Scheme } from "./composio.ts";

export type BetaApp = ComposioTool & { name: string; group: AppGroup };

const SIGN_IN: Readonly<Record<string, { scheme: Scheme; managed: boolean }>> = {
  click: { scheme: "OAUTH2", managed: true },
  self: { scheme: "DCR_OAUTH", managed: true },
  key: { scheme: "API_KEY", managed: false },
  bearer: { scheme: "BEARER_TOKEN", managed: false },
  basic: { scheme: "BASIC", managed: false },
  ours: { scheme: "OAUTH2", managed: false },
};

const ROWS = \`
${rows.map((a) => `${a.id}|${a.name}|${a.group}|${a.by}`).join("\n")}
\`;

export const BETA: readonly BetaApp[] = ROWS.trim()
  .split("\\n")
  .filter(Boolean)
  .map((row) => {
    const [toolkit, name, group, by] = row.split("|");
    return { toolkit, name, group: group as AppGroup, ...SIGN_IN[by] };
  });
`,
  );

// The apps we already have, read in a process of their own: this one loads the catalog again once the new list is written.
if (!existsSync(new URL("beta.ts", lib))) write([]);
const READ_OURS = `const { ALL_APPS } = await import(${JSON.stringify(new URL("catalog.ts", lib).href)}); console.log(JSON.stringify(ALL_APPS.filter((a) => !a.beta).map((a) => ({ toolkit: a.toolkit, name: a.name }))))`;
const ours = JSON.parse(execFileSync(process.execPath, ["--no-warnings", "--input-type=module", "-e", READ_OURS], { encoding: "utf8" })), ids = new Set(ours.map((a) => a.toolkit)), names = new Set(ours.map((a) => flat(a.name)));

const all = [...(await page("/toolkits.md", "all.md")).matchAll(/^\| \[(.+?)\]\(\/toolkits\/(.+?)\.md\) \| `.+?` \| (\d+) \| \d+ \| (.*?) \| (.*?) \|$/gm)].map(([, name, id, tools, auth, managed]) => ({ id, name: name.replace(/\s+/g, " ").trim(), mcp: id.endsWith("_mcp"), tools: +tools, by: signIn(auth.split(", "), managed === "Yes") }));
const out = { ours: 0, copy: 0, "no sign-in": 0, vault: 0, "nothing to run": 0 }, found = [];
const taken = new Set(names);
// The website already spells many of these the way their makers do.
const spelled = new Map(JSON.parse(readFileSync(new URL("scripts/pages/apps.json", root), "utf8")).map((a) => [flat(a.name), a.name]));
// One that connects now comes before one that needs an app of ours, an app's own toolkit before its MCP copy, and the
// one with more actions before a namesake.
for (const a of all.sort((x, y) => (x.by === "ours") - (y.by === "ours") || x.mcp - y.mcp || y.tools - x.tools)) {
  const name = a.mcp ? a.name.replace(/\s*MCP$/i, "") : a.name, key = flat(name);
  if (ids.has(a.id) || SOCIAL.includes(a.id.replace(/_mcp$/, ""))) out.ours++;
  else if (taken.has(key) || (a.mcp && (ids.has(a.id.slice(0, -4)) || names.has(flat(a.id.slice(0, -4)))))) out.copy++;
  else if (!a.by) out["no sign-in"]++;
  else {
    taken.add(key);
    found.push({ ...a, name: (spelled.get(key) ?? name).replace(/\s*\|\s*/g, " ") });
  }
}
const left = [...found];
await Promise.all(Array.from({ length: 12 }, async () => {
  for (let a; (a = left.shift()); ) {
    const text = await page(`/toolkits/${a.id}.md`, `t-${a.id}.md`);
    a.about = text.match(/^# .+\n\n(.+)/m)?.[1] ?? "";
    a.category = text.match(/\*\*Category:\*\* (.*)/)?.[1] ?? "";
    a.group = groupOf(a.category, `${a.name} ${a.about}`);
    a.list = [...text.split("\n## Triggers")[0].matchAll(/^### (.+)\n\n\*\*Slug:\*\* `(.+?)`\n\n?(.*)/gm)].map(([, name, slug, description]) => ({ name, slug, description, tags: [] }));
  }
}));
write(found);

// Sort each app's actions with the app's own rules, so a page never lists one Telos refuses to run. Composio's
// public docs leave out its read-only mark, so a name that says "get" or "list" stands in for it here.
const { kindOf, READ } = await import(new URL("actions.ts", lib));
const pages = {}, keep = [];
for (const a of found) {
  const kind = (t) => kindOf(a.id, t.slug.split("_").some((w) => READ.has(w)) ? { ...t, tags: ["readOnlyHint"] } : t).kind;
  const pick = (k) => cleanActions(a.list.filter((t) => kind(t) === k).map((t) => t.name));
  const x = { read: pick("read"), write: pick("write") };
  if (VAULT.test(`${a.name} ${a.about}`) && /security/.test(a.category + a.about)) out.vault++;
  else if (!x.read.n && !x.write.n) out["nothing to run"]++;
  else {
    keep.push(a);
    pages[a.id] = { name: a.name, group: a.group, by: a.by, ...x };
  }
}
keep.sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase(), "en"));
write(keep);
writeFileSync(new URL("scripts/pages/beta.json", root), `{\n${keep.map((a) => `${JSON.stringify(a.id)}: ${JSON.stringify(pages[a.id])}`).join(",\n")}\n}\n`);
const count = (k) => Object.entries(Object.groupBy(keep, (a) => a[k])).map(([g, l]) => `${g} ${l.length}`).join(", ");
console.log(`${keep.length} apps\nsign-in: ${count("by")}\ngroups: ${count("group")}\nleft out: ${Object.entries(out).map(([k, n]) => `${k} ${n}`).join(", ")}`);
