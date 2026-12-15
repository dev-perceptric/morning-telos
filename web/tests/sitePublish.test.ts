// Publishing sites: which hosts are sites (src/lib/sites/host.ts), and Archon's publish tools and their approvals
// (src/lib/sites/publish.ts) against a fake database.
import assert from "node:assert/strict";
import test from "node:test";
import type { ToolContext, ToolDef } from "../src/lib/agentLoop.ts";
import { hostEnv, hostOf, isSiteHost, slugFor } from "../src/lib/sites/host.ts";
import { isSiteApproval, publishToolSource, runSiteApproval, SITE_PRODUCT, type PublishDeps, type SiteState } from "../src/lib/sites/publish.ts";
import { cleanSite } from "../src/lib/sites/schema.ts";
import type { StoredSite } from "../src/lib/sites/siteTools.ts";

const ENV = hostEnv({ SITES_DOMAIN: ".mtsites.com.", APP_URL: "https://chat.morningtelos.com" });
const SLUG_MAX = 40;
const AUTOPILOT = 2;
const SECOND = 2;
const MISSING = 9;
const has = (text: string, phrase: string) => assert.ok(text.includes(phrase), `"${phrase}" not in: ${text}`);

test("host settings come from the environment", () => {
  assert.deepEqual(ENV, { sitesDomain: "mtsites.com", appHost: "chat.morningtelos.com" });
  assert.equal(hostEnv({}).sitesDomain, "");
  assert.equal(hostEnv({ APP_URL: "not a url" }).appHost, "chat.morningtelos.com");
  assert.equal(hostOf("Lopez.MTSites.com:443"), "lopez.mtsites.com");
  assert.equal(hostOf("lopez.com."), "lopez.com");
  assert.equal(hostOf(null), "");
});

test("only customer hosts are sites", () => {
  assert.equal(isSiteHost("lopez.mtsites.com", ENV), true);
  assert.equal(isSiteHost("www.lopezplumbing.com", ENV), true);
  const ours = ["chat.morningtelos.com", "morningtelos.com", "www.morningtelos.com", "mtsites.com", "web:3000", "localhost:3000", "149.56.19.140", "", null];
  ours.forEach((h) => assert.equal(isSiteHost(h, ENV), false, String(h)));
  assert.equal(isSiteHost("lopez.mtsites.com", hostEnv({})), false, "no SITES_DOMAIN means no sites");
});

test("slugs come from the business name", () => {
  assert.equal(slugFor("José's Plumbing & Heating", new Set()), "jose-s-plumbing-heating");
  assert.equal(slugFor("Lopez", new Set(["lopez", "lopez-2"])), "lopez-3");
  assert.ok(slugFor("!!!", new Set()).length > 0);
  assert.ok(slugFor("x".repeat(SLUG_MAX + SLUG_MAX), new Set()).length <= SLUG_MAX);
});

const WS = { id: "w1", name: "B", website: null } as ToolContext["workspace"];
const ctx = (agent: ToolContext["agent"], trust: ToolContext["trust"] = 0): ToolContext => ({ workspace: WS, agent, threadId: "t1", trust, emit: () => {} });

const SITE = { name: "Lopez Plumbing", theme: { preset: "warm" }, pages: [{ path: "/", title: "Lopez Plumbing | Austin", sections: [{ type: "hero", variant: "centered", heading: "Same-day plumbing", button: { label: "Call now", to: "tel:5125550100" } }] }] };
const DRAFT = ((c) => (c.ok ? c.value : assert.fail(c.error)))(cleanSite(SITE)) as StoredSite;

/** A fake database: one draft, its versions, and every approval and write. */
function fake(o: { domain?: string; draft?: StoredSite | null; taken?: string[]; own?: string } = {}) {
  const box = { draft: o.draft === undefined ? structuredClone(DRAFT) : o.draft, state: { slug: null, liveVersion: null, versions: [] } as SiteState, approvals: [] as Record<string, unknown>[], activity: [] as string[], writes: [] as string[] };
  const deps: PublishDeps = {
    load: async (ws) => (ws === WS.id ? box.draft : null),
    state: async (ws) => (ws === WS.id && box.draft ? box.state : null),
    takenSlugs: async () => new Set(o.taken ?? []),
    publish: async (ws, _doc, slug) => {
      const version = box.state.versions.length + 1;
      box.writes.push(`publish ${ws} ${slug} ${version}`);
      box.state = { slug: box.state.slug ?? slug, liveVersion: version, versions: [{ version, at: "2027-01-08T10:00:00Z" }, ...box.state.versions] };
      return version;
    },
    setLive: async (ws, version) => {
      box.writes.push(`live ${ws} ${version}`);
      box.state = { ...box.state, liveVersion: version };
    },
    saveApproval: async (a) => {
      box.approvals.push(a as unknown as Record<string, unknown>);
      return { id: box.approvals.length };
    },
    activity: async (row) => {
      box.activity.push(row.text);
    },
    sitesDomain: o.domain ?? "mtsites.com",
    liveDomain: async (ws) => (ws === WS.id ? (o.own ?? null) : null),
  };
  return { deps, box };
}

async function tools(f: ReturnType<typeof fake>, trust: ToolContext["trust"] = 0) {
  const list = (await publishToolSource(f.deps)(ctx("web", trust))).tools as ToolDef[];
  const by = Object.fromEntries(list.map((t) => [t.definition.name, t]));
  return { names: list.map((t) => t.definition.name), list, run: (name: string, input: Record<string, unknown> = {}) => by[name].run(input, ctx("web", trust)) };
}

test("only Archon gets the publish tools, and the ones that change the site wait for approval", async () => {
  const f = fake();
  assert.equal((await publishToolSource(f.deps)(ctx("sales"))).tools.length, 0);
  const { names, list } = await tools(f);
  assert.deepEqual(names, ["site_status", "publish_site", "rollback_site", "take_site_offline"]);
  assert.deepEqual(list.map((t) => Boolean(t.write)), [false, true, true, true]);
});

test("publish_site saves an approval, and the approval puts the site live", async () => {
  const f = fake({ taken: ["lopez-plumbing"] });
  const { run } = await tools(f);
  const r = await run("publish_site");
  assert.equal(r.isError, undefined);
  has(String(r.content), "approval");
  assert.equal(f.box.writes.length, 0, "nothing runs before the owner approves");
  const ap = f.box.approvals[0];
  assert.equal(ap.product, SITE_PRODUCT);
  assert.equal(ap.tool, "publish_site");
  assert.equal(isSiteApproval({ product: String(ap.product) }), true);
  assert.equal(isSiteApproval({ product: "arrowsterr" }), false);
  has(f.box.activity[0], "Publish the website");

  const done = await runSiteApproval({ workspace_id: "w1", agent: "web", product: SITE_PRODUCT, tool: "publish_site", input: {} }, f.deps);
  assert.equal(done.ok, true);
  has(done.text, "Version 1 of the website is published");
  has(done.text, "connects their own domain");
  assert.deepEqual(f.box.writes, ["publish w1 lopez-plumbing-2 1"]);

  const again = await runSiteApproval({ workspace_id: "w1", agent: "web", product: SITE_PRODUCT, tool: "publish_site", input: {} }, f.deps);
  has(again.text, "Version 2");
});

test("on autopilot the change runs at once", async () => {
  const f = fake({ own: "www.lopezplumbing.com" });
  const { run } = await tools(f, AUTOPILOT);
  const r = await run("publish_site");
  has(String(r.content), "live at https://www.lopezplumbing.com (version 1)");
  assert.equal(f.box.approvals.length, 0);
  has(f.box.activity[0], "autopilot");
});

test("publishing needs a site domain, a draft and a draft that checks out", async () => {
  has(String((await (await tools(fake({ domain: "" }))).run("publish_site")).content), "isn't set up");
  has(String((await (await tools(fake({ draft: null }))).run("publish_site")).content), "no site");
  const broken = structuredClone(DRAFT);
  broken.pages = [];
  const r = await (await tools(fake({ draft: broken }))).run("publish_site");
  assert.equal(r.isError, true);
  has(String(r.content), "problem");
});

test("rollback and offline check the versions first", async () => {
  const f = fake({ own: "www.lopezplumbing.com" });
  const t = await tools(f, AUTOPILOT);
  has(String((await t.run("take_site_offline")).content), "isn't live");
  await t.run("publish_site");
  await t.run("publish_site");
  has(String((await t.run("rollback_site", { version: SECOND })).content), "already live");
  has(String((await t.run("rollback_site", { version: MISSING })).content), "no version 9");
  has(String((await t.run("rollback_site", { version: "x" })).content), "version number");
  has(String((await t.run("rollback_site", { version: 1 })).content), "Version 1");
  assert.equal(f.box.state.liveVersion, 1);
  has(String((await t.run("site_status")).content), "Live at https://www.lopezplumbing.com, version 1.");
  has(String((await t.run("site_status")).content), "version 1, published 2027-01-08 (live)");
  has(String((await t.run("take_site_offline")).content), "offline");
  assert.equal(f.box.state.liveVersion, null);
  has(String((await t.run("site_status")).content), "Not live");
});

test("an approval runs only for Archon's own known change, checked again", async () => {
  const f = fake();
  const base = { workspace_id: "w1", agent: "web", product: SITE_PRODUCT, tool: "publish_site", input: {} };
  assert.equal((await runSiteApproval({ ...base, agent: "sales" }, f.deps)).ok, false);
  assert.equal((await runSiteApproval({ ...base, tool: "delete_everything" }, f.deps)).ok, false);
  assert.equal((await runSiteApproval({ ...base, product: "arrowsterr" }, f.deps)).ok, false);
  assert.equal((await runSiteApproval({ ...base, tool: "take_site_offline" }, f.deps)).ok, false, "the site isn't live any more");
  const failing = fake();
  failing.deps.publish = async () => {
    throw new Error("db down");
  };
  const r = await runSiteApproval(base, failing.deps);
  assert.equal(r.ok, false);
  has(r.text, "couldn't be changed");
});

test("a published site without the owner's domain says no one can see it yet", async () => {
  const t = await tools(fake(), AUTOPILOT);
  await t.run("publish_site");
  has(String((await t.run("site_status")).content), "Version 1 is published, but no one can see it until the owner connects their own domain");
});
