// Midas's lead search (src/lib/prospectTools.ts) with a fake MoltSets: only Midas gets it, filters are cleaned, the
// plan's daily cap holds, errors are plain, and the list tells Midas to save and ask before writing.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { ToolContext } from "../src/lib/agentLoop.ts";
import type { CompanyHit, Filters, MoltSets, PersonHit } from "../src/lib/moltsets.ts";
import { MoltSetsError } from "../src/lib/moltsets.ts";
import { cleanFilters, NOT_SET_UP, prospectToolSource, prospectTools, ROWS_DEFAULT, type ProspectDeps } from "../src/lib/prospectTools.ts";

const WS = "ws-1";
const CAP = 3;
const TOTAL = 1204;
const FAIR_USE = 429;
const MANY = 30;
const MOST = 25;

const ctx = (agent: ToolContext["agent"] = "sales") => ({ workspace: { id: WS }, agent }) as unknown as ToolContext;

const PERSON: PersonHit = {
  key: "p1",
  name: "Ava Lind",
  title: "Office Manager",
  seniority: "Manager",
  city: "Austin",
  state: "Texas",
  country: "United States",
  linkedin: "https://www.linkedin.com/in/ava-lind",
  email: "ava@ferrodental.com",
  company: { name: "Ferro Dental", domain: "ferrodental.com", size: "11-20", industry: "Health and Pharmaceuticals" },
};
const NO_EMAIL: PersonHit = { ...PERSON, key: "p2", name: "Ben Ruiz", email: null, linkedin: null };
const COMPANY: CompanyHit = { key: "acme.com", name: "Acme Dental", domain: "acme.com", industry: "Health and Pharmaceuticals", employeeRange: "21-50", revenueRange: "$1M - $5M", city: "Austin", state: "Texas", country: "United States" };

function setup(o: { cap?: number; fail?: unknown; people?: PersonHit[] } = {}) {
  const asked: { kind: string; filters: Filters; limit?: number }[] = [];
  const used = { n: 0 };
  const client = {
    async searchPeople(filters: Filters, limit?: number) {
      asked.push({ kind: "people", filters, limit });
      if (o.fail) throw o.fail;
      return { rows: o.people ?? [PERSON, NO_EMAIL], total: TOTAL };
    },
    async searchCompanies(filters: Filters, limit?: number) {
      asked.push({ kind: "companies", filters, limit });
      return { rows: [COMPANY], total: 1 };
    },
  } as MoltSets;
  const cap = o.cap ?? CAP;
  const deps: ProspectDeps = { client, limit: async () => cap, take: async () => ++used.n <= cap };
  const [people, companies] = prospectTools(deps);
  return { asked, used, deps, people: people!, companies: companies! };
}

test("only Midas gets lead search, and without a key he's told it isn't on yet", async () => {
  const { deps } = setup();
  const names = async (d: ProspectDeps, agent: ToolContext["agent"]) => (await prospectToolSource(d)(ctx(agent))).tools.map((t) => t.definition.name);
  assert.deepEqual(await names(deps, "sales"), ["find_people", "find_companies"]);
  assert.deepEqual(await names(deps, "support"), []);
  assert.deepEqual(await prospectToolSource({ ...deps, client: null })(ctx("sales")), { tools: [], missing: [NOT_SET_UP] });
  assert.deepEqual(await prospectToolSource({ ...deps, client: null })(ctx("seo")), { tools: [], missing: [] });
});

test("filters are cleaned: only known keys, trimmed, deduped, empty lists left out", () => {
  assert.deepEqual(cleanFilters({ title: [" Office Manager ", "Office Manager", "", CAP], city: [], bogus: ["x"], state: "Texas" }, ["title", "city", "state"]), { title: ["Office Manager"] });
  const many = Array.from({ length: MANY }, (_, i) => `t${i}`);
  assert.ok(cleanFilters({ title: many }, ["title"]).title!.length < MANY);
});

test("find_people lists the people, says how many matched, and tells Midas to save and ask first", async () => {
  const { people, asked } = setup();
  const r = await people.run({ list_name: "Office managers in Austin", title: ["Office Manager"], city: ["Austin"] }, ctx());
  assert.equal(r.isError, undefined);
  assert.deepEqual(asked, [{ kind: "people", filters: { title: ["Office Manager"], city: ["Austin"] }, limit: ROWS_DEFAULT }]);
  assert.ok(r.content.startsWith("Office managers in Austin: 2 of 1,204 matches."));
  assert.ok(r.content.includes("1. Ava Lind | Office Manager | Ferro Dental, ferrodental.com | 11-20 people | Austin, Texas, United States | email ava@ferrodental.com"));
  assert.ok(r.content.split("\n").some((l) => l.startsWith("2. Ben Ruiz") && l.endsWith("| no email")));
  assert.ok(r.content.includes("save_lead"));
  assert.ok(r.content.includes("waits for the owner's OK"));
  assert.ok(r.content.includes("Never make up an email"));
  await people.run({ title: ["CEO"], rows: MANY }, ctx());
  assert.equal(asked[1]!.limit, MOST, "never more than a page");
});

test("a search with no filter doesn't run or count", async () => {
  const { people, companies, asked, used } = setup();
  assert.equal((await people.run({ list_name: "x" }, ctx())).isError, true);
  assert.equal((await companies.run({ bogus: ["x"] }, ctx())).isError, true);
  assert.equal(asked.length, 0);
  assert.equal(used.n, 0);
});

test("the plan's daily cap holds, and an ended plan can't search", async () => {
  const { people, asked } = setup();
  await Promise.all(Array.from({ length: CAP }, () => 0).map(() => people.run({ title: ["CEO"] }, ctx())));
  const over = await people.run({ title: ["CEO"] }, ctx());
  assert.equal(over.isError, true);
  assert.ok(over.content.includes("all 3 lead searches the plan allows today"));
  assert.equal(asked.length, CAP);
  const ended = await setup({ cap: 0 }).people.run({ title: ["CEO"] }, ctx());
  assert.ok(ended.content.includes("plan has ended"));
});

test("MoltSets errors come back in plain words, and an empty search says to loosen a filter", async () => {
  const logs: string[] = [];
  const { people, deps } = setup({ fail: new MoltSetsError("fair_use_limit_exceeded", FAIR_USE, "fair use") });
  deps.log = (m) => void logs.push(m);
  const r = await prospectTools(deps)[0]!.run({ title: ["CEO"] }, ctx());
  assert.equal(r.isError, true);
  assert.ok(r.content.includes("limit is reached"));
  assert.ok(logs[0]!.includes(WS));
  void people;
  assert.ok((await setup({ people: [] }).people.run({ title: ["CEO"] }, ctx())).content.includes("Loosen a filter"));
});

test("find_companies lists businesses and points to find_people for the right person", async () => {
  const { companies, asked } = setup();
  const r = await companies.run({ industry: ["Health and Pharmaceuticals"], state: ["Texas"] }, ctx());
  assert.deepEqual(asked[0]!.filters, { industry: ["Health and Pharmaceuticals"], state: ["Texas"] });
  assert.ok(r.content.includes("1. Acme Dental | acme.com | Health and Pharmaceuticals | 21-50 people | revenue $1M - $5M | Austin, Texas, United States"));
  assert.ok(r.content.includes("find_people with company_domain"));
});

test("each plan has a daily cap on lead searches that grows with the plan, and none once it ends", async () => {
  const { leadSearchLimit, PLANS } = await import("../src/lib/plans.ts");
  assert.equal(leadSearchLimit("expired"), 0);
  assert.ok(leadSearchLimit("trial") > 0);
  assert.ok(leadSearchLimit("trial") < leadSearchLimit("starter"));
  assert.ok(leadSearchLimit("starter") < leadSearchLimit("pro"));
  assert.equal(leadSearchLimit("pro"), PLANS.pro.leadSearches);
});
