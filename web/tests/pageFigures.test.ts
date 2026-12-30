// The drawings and app logos on the website's use case pages (src/lib/figures/pages.ts, scripts/build_use_case.py).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { APPS } from "../src/lib/composio/catalog.ts";
import { askFromLink, ASK_MAX } from "../src/lib/emailLinks.ts";
import { figureSeconds, TURN, type FigureName, type Shape } from "../src/lib/figures/figures.ts";
import { coins, drawAny, hourglass, isDrawing, PAGE_FIGURES, scene, SCENE, SPOT_COUNT } from "../src/lib/figures/pages.ts";
import type { AgentKey } from "../src/lib/team.ts";
import { formatCredits, monthlyCredits, PLANS, TRIAL_DAYS } from "../src/lib/plans.ts";

const ROOT = new URL("../../", import.meta.url);
const read = (p: string) => readFileSync(new URL(p, ROOT), "utf8");
// A number in a path: matches "12", "-3.5" in "M12 -3.5L", nothing in "MLZ".
// https://regex101.com/?regex=-%3F%5Cd%2B%28%3F%3A%5C.%5Cd%2B%29%3F&flags=g&testString=M12%20-3.5L
const NUMBER = /-?\d+(?:\.\d+)?/g;
/** Every point of every shape is inside the frame. */
function inside(shapes: Shape[], wide: number, tall: number, name: string) {
  for (const s of shapes) {
    assert.ok(!s.d.includes("NaN"), name);
    const n = (s.d.match(NUMBER) ?? []).map(Number);
    for (let i = 0; i < n.length; i += 2) assert.ok(n[i] >= 0 && n[i] <= wide && n[i + 1] >= 0 && n[i + 1] <= tall, `${name}: ${n[i]}, ${n[i + 1]}`);
  }
}

test("every page drawing stays in its frame, moves, and has the clay accent", () => {
  for (const f of PAGE_FIGURES) {
    for (const turn of [-TURN, 0, TURN]) for (let t = 0; t < 6; t += 0.1) inside(drawAny(f, t, turn), 400, 320, `${f} ${t}`);
    assert.notDeepEqual(drawAny(f, 1), drawAny(f, 1.7), f);
    assert.ok(drawAny(f).some((s) => s.look.toLowerCase().includes("accent")), f);
  }
});

test("the app's own drawings work by name too, and an unknown name doesn't", () => {
  assert.ok(isDrawing("clock") && isDrawing("pen"));
  assert.ok(!isDrawing("dragon") && !isDrawing("toString"));
  assert.deepEqual(drawAny("clock", figureSeconds("clock" as FigureName)), drawAny("clock", 0));
});

test("the coins and the hourglass follow the number, and hold at both ends", () => {
  for (const show of [coins, hourglass]) {
    for (const level of [0, 0.31, 0.5, 1]) for (const turn of [-TURN, TURN]) inside(show(level, 3, turn), 400, 320, `${show.name} ${level}`);
    assert.notDeepEqual(show(0.2), show(0.8));
    assert.deepEqual(show(5), show(1));
  }
  assert.ok(coins(1).length > coins(0.2).length);
});

test("every logo gets its own tile, and nothing leaves the scene", () => {
  for (const turn of [-TURN, 0, TURN])
    for (let t = 0; t < 5; t += 0.1) {
      const s = scene(SPOT_COUNT, 2, Array(SPOT_COUNT).fill(1), t, turn);
      inside([...s.back, ...s.socket, ...s.parcel, ...s.tiles.flatMap((l) => l.tile)], SCENE.w, SCENE.h, `scene ${t}`);
      assert.deepEqual(s.tiles.map((l) => l.index).sort(), [...Array(SPOT_COUNT).keys()]);
      assert.equal(new Set(s.tiles.map((l) => l.matrix)).size, SPOT_COUNT);
    }
  assert.equal(scene(0, 0, []).tiles.length, 0);
  // A job that needs no app still moves its tiles, and sends nothing.
  for (let t = 0; t < 5; t += 0.1) assert.equal(scene(SPOT_COUNT, 0, [], t).parcel.length, 0);
});

test("the website's script is built from the drawings as they are now", () => {
  const before = read("site/assets/figures.js");
  execFileSync(process.execPath, ["--no-warnings", "scripts/build_figures.mjs"], { cwd: ROOT });
  assert.equal(read("site/assets/figures.js"), before, "run: node scripts/build_figures.mjs");
});

/** A value from scripts/build_use_case.py. */
const fromBuilder = (what: string): unknown =>
  JSON.parse(execFileSync("python3", ["-c", `import sys, json; sys.path.insert(0, 'scripts'); import build_use_case as b; print(json.dumps(${what}))`], { cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }));

test("the use case pages only show apps people can connect, and give each kind of job the right ones", () => {
  const [logo, seen, canUse] = fromBuilder("[b.LOGO, b.SEEN, b.CAN_USE]") as [Record<string, string>, Record<string, string>, Record<string, string[]>];
  const social = ["Instagram", "LinkedIn", "TikTok"];
  assert.deepEqual(Object.keys(logo).filter((n) => !social.includes(n)).sort(), APPS.filter((a) => a.managed).map((a) => a.name).sort());
  for (const slug of [...Object.values(logo), ...Object.values(seen)]) assert.ok(existsSync(new URL(`site/img/apps/${slug}.svg`, ROOT)), slug);
  // The site's kinds of jobs, by the app's (forAgents in the catalog). Planning looks across every app.
  const KIND: Record<string, AgentKey | null> = { sales: "sales", support: "support", scheduling: "forms", email: "email", social: "social", seo: "seo", automations: "web", planning: null };
  assert.deepEqual(Object.keys(canUse).sort(), Object.keys(KIND).sort());
  for (const [who, names] of Object.entries(canUse)) {
    const kind = KIND[who];
    const all = APPS.filter((a) => a.managed && (kind === null || a.forAgents.includes(kind))).map((a) => a.toolkit);
    // Posts go out through Telos's own social tools, so these channels aren't in the catalog.
    const mine = names.filter((n) => !social.includes(n)).map((n) => logo[n]);
    assert.deepEqual(mine.sort(), all.sort(), who);
    assert.equal(names.some((n) => social.includes(n)), who === "social", who);
  }
});

const PAGES_DIR = new URL("site/use-cases/", ROOT);
const slugs = readdirSync(PAGES_DIR, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
const pageOf = (slug: string) => readFileSync(new URL(slug ? `${slug}/index.html` : "index.html", PAGES_DIR), "utf8");

test("the use case pages on the site are the ones the builder makes now", () => {
  const made = fromBuilder("b.built()") as Record<string, string>;
  assert.deepEqual(Object.keys(made).filter(Boolean).sort(), [...slugs].sort());
  for (const [slug, html] of Object.entries(made)) assert.ok(pageOf(slug) === html, `${slug}: run python3 scripts/build_use_case.py`);
});

test("every page has the same top menu, the one the builder makes, and its links open pages", () => {
  // The menu in a page. Matches <header class="nav">hi</header>, nothing in <header class="post">hi</header>.
  // https://regex101.com/?regex=%3Cheader%20class%3D%22nav%22.%2A%3F%3C%5C%2Fheader%3E&flags=s&testString=%3Cheader%20class%3D%22nav%22%3Ehi%3C%2Fheader%3E
  const HEADER = /<header class="nav".*?<\/header>/s;
  const [now, count] = JSON.parse(execFileSync("python3", ["-c", "import sys, json; sys.path.insert(0, 'scripts'); import build_menu as m; print(json.dumps([m.header(m.HEADER.search((m.SITE / 'index.html').read_text())[0]), len(m.U.PAGES)]))"], { cwd: ROOT, encoding: "utf8" })) as [string, number];
  assert.ok(now.includes(`Browse all ${count} jobs`));
  const files = (readdirSync(new URL("site/", ROOT), { recursive: true }) as string[]).filter((f) => f.endsWith(".html") && !f.startsWith("demo"));
  for (const f of files) assert.ok(read(`site/${f}`).match(HEADER)?.[0] === now, `${f}: run python3 scripts/build_menu.py`);
  // Matches href="/blog/", nothing in href="/#how" or href="https://x.com/".
  // https://regex101.com/?regex=href%3D%22%5C%2F%28%5B%5E%22%23%5D%2B%29%22&flags=g&testString=href%3D%22%2Fblog%2F%22
  for (const [, to] of now.matchAll(/href="\/([^"#]+)"/g)) assert.ok(existsSync(new URL(`site/${to}index.html`, ROOT)), to);
});

test("the pricing page is the one the builder makes, and the homepage gives the same prices", () => {
  const made = JSON.parse(execFileSync("python3", ["-c", "import sys, json; sys.path.insert(0, 'scripts'); import build_pricing as b; print(json.dumps(b.page()))"], { cwd: ROOT, encoding: "utf8" })) as string;
  assert.ok(read("site/pricing/index.html") === made, "run python3 scripts/build_pricing.py");
  assert.ok(read("site/index.html").includes(`free for ${TRIAL_DAYS} days, and all you need is an email address. After that, it&rsquo;s $${PLANS.base.price} a month for your whole team, with ${formatCredits(monthlyCredits("base"))} credits.`));
  assert.ok(read("site/sitemap.xml").includes("https://morningtelos.com/pricing/"));
});

test("the job pages are the ones the builder makes, and only show apps that go with each job", () => {
  const [made, copy, canUse, seen, logos] = JSON.parse(
    execFileSync("python3", ["-c", "import sys, json; sys.path.insert(0, 'scripts'); import build_agent as b; print(json.dumps([b.built(), b.AGENTS, b.U.CAN_USE, list(b.U.SEEN), list(b.U.LOGO)]))"], { cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }),
  ) as [Record<string, string>, { key: string; works: string[]; does: [string, string, string, string[]][]; rules: [string, string, string][] }[], Record<string, string[]>, string[], string[]];
  assert.equal(Object.keys(made).length, 9, "eight jobs and the page that lists them");
  for (const [slug, html] of Object.entries(made)) {
    assert.ok(read(`site/ai-employees/${slug ? `${slug}/` : ""}index.html`) === html, `${slug}: run python3 scripts/build_agent.py`);
    assert.ok(!/undefined|&amp;rsquo;|Help Scout|Google Meet|Stripe/.test(html.slice(html.indexOf("<main"), html.indexOf("</main>"))), slug);
    // Matches href="/use-cases/sales/" and src="/img/a.webp", nothing in href="https://x.com/".
    // https://regex101.com/?regex=%28%3F%3Asrc%7Chref%29%3D%22%5C%2F%28%5B%5E%22%23%5D%2B%29%22&flags=g&testString=href%3D%22%2Fuse-cases%2Fsales%2F%22
    for (const [, to] of html.matchAll(/(?:src|href)="\/([^"#]+)"/g)) assert.ok(existsSync(new URL(`site/${to.endsWith("/") ? `${to}index.html` : to}`, ROOT)), `${slug}: ${to}`);
  }
  for (const a of copy) {
    // An automation can link any app, and SEO looks at places nobody connects.
    const may = a.key === "automations" ? logos : a.key === "seo" ? [...canUse.seo, ...seen] : canUse[a.key];
    for (const app of [...a.works, ...a.does.flatMap((d) => d[3])]) assert.ok(may.includes(app), `${a.key}: ${app}`);
    // Anything that changes something outside waits for the owner, so no such row may say it only reads.
    for (const [, what, how] of a.rules) if (/^(Add|Answer|Book|Email|Pause|Publish|Reply|Send|Turn|Update)\b/.test(what)) assert.notEqual(how, "read", `${a.key}: ${what}`);
  }
});

test("every use case page has its own title, description and heading, and is in the sitemap", () => {
  const map = read("site/sitemap.xml");
  // A tag's text or content. Matches "<title>Hi</title>", nothing in "<title></title>".
  // https://regex101.com/?regex=%3Ctitle%3E%28.%2B%3F%29%3C%5C%2Ftitle%3E&testString=%3Ctitle%3EHi%3C%2Ftitle%3E
  for (const tag of [/<title>(.+?)<\/title>/, /<meta name="description" content="(.+?)">/, /<h1>(.+?)<\/h1>/]) {
    const all = ["", ...slugs].map((s) => pageOf(s).match(tag)?.[1]);
    assert.ok(all.every(Boolean), String(tag));
    assert.equal(new Set(all).size, all.length, String(tag));
  }
  for (const s of slugs) assert.ok(map.includes(`<loc>https://morningtelos.com/use-cases/${s}/</loc>`), s);
});

test("every link between the use case pages opens a page, and every picture is there", () => {
  for (const s of ["", ...slugs]) {
    const html = pageOf(s);
    // Matches href="/use-cases/sales/", nothing in href="https://x.com/use-cases/".
    // https://regex101.com/?regex=href%3D%22%5C%2Fuse-cases%5C%2F%28%5B%5E%22%5D*%29%22&flags=g&testString=href%3D%22%2Fuse-cases%2Fsales%2F%22
    for (const [, to] of html.matchAll(/href="\/use-cases\/([^"]*)"/g)) assert.ok(to === "" || slugs.includes(to.replace("/", "")), `${s} links to ${to}`);
    // Matches src="/img/apps/gmail.svg", nothing in src="https://x.com/a.svg".
    // https://regex101.com/?regex=%28%3F%3Asrc%7Chref%29%3D%22%28%5C%2Fimg%5C%2F%5B%5E%22%5D%2B%29%22&flags=g&testString=src%3D%22%2Fimg%2Fapps%2Fgmail.svg%22
    for (const [, img] of html.matchAll(/(?:src|href)="(\/img\/[^"]+)"/g)) assert.ok(existsSync(new URL(`site${img}`, ROOT)), `${s}: ${img}`);
  }
});

test("each job's link types its whole message into the app", () => {
  const jobs = fromBuilder("[[p['slug'], b.plain_text(p['prompt']), b.try_link(p)] for p in b.PAGES]") as [string, string, string][];
  // Every folder is a job, apart from the six department pages.
  assert.equal(jobs.length, slugs.length - 6);
  for (const [slug, message, link] of jobs) {
    assert.ok(message.length <= ASK_MAX, slug);
    const url = new URL(link);
    assert.equal(askFromLink(url.search), message, slug);
    assert.equal(url.searchParams.get("from"), slug);
  }
});

test("no two jobs share a long run of words, so each page is worth reading on its own", () => {
  const RUN = 14;
  const jobs = fromBuilder("[[p['slug'], [p['line'], p['lead'], p['answer'], p['world'], p['apps_note'], p['runs'].replace(b.REPEAT, ''), p['ok'], p['calc']['note'], p['prompt'], *[r['draft'] for r in p['rows']], *[s[2] for s in p['steps']], *[a for _, a in p['faqs'][:-1]]]] for p in b.PAGES]") as [string, string[]][];
  const seen = new Map<string, string>();
  for (const [slug, texts] of jobs)
    for (const text of texts) {
      const words = text.toLowerCase().split(/\s+/);
      for (let i = 0; i + RUN <= words.length; i++) {
        const run = words.slice(i, i + RUN).join(" ");
        assert.ok(!seen.has(run) || seen.get(run) === slug, `${slug} and ${seen.get(run)}: ${run}`);
        seen.set(run, slug);
      }
    }
});
