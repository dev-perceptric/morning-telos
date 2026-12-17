// The MoltSets client (src/lib/moltsets.ts) with a fake network: a hiccup is tried again and then works, a fair-use
// stop and a bad key are reported at once and never retried, and rows are read in one shape. Copied from Omniscient's
// tests/moltsets.test.ts, trimmed to the two searches.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bareDomain, linkedinUrl, moltsets, MoltSetsError, PAGE_MAX, plainMoltSetsError, readCompany, readPerson, waitFor } from "../src/lib/moltsets.ts";

type Call = { tool: string; body: Record<string, unknown> };
const noWait = async () => {};
const ok = (results: unknown, status = "ok") => Response.json({ results, status, metadata: {} });
const err = (status: number, code: string, retryAfter?: number) => Response.json({ error: { code, message: code }, metadata: retryAfter ? { retry_after: retryAfter } : {} }, { status });

const SERVER_ERROR = 500;
const TOO_MANY = 429;
const BUSY = 503;
const UNAUTHORIZED = 401;
const INVALID = 422;
const PAYMENT = 402;
const HTTP = { serverError: SERVER_ERROR, tooMany: TOO_MANY, busy: BUSY, unauthorized: UNAUTHORIZED, invalid: INVALID, payment: PAYMENT } as const;
const FAIR_USE_RESET_S = 7200;
const TOTAL = 278;
const TOO_MANY_ROWS = 500;
const BASE_WAIT = 100;
const CONCURRENCY_WAIT = 1000;
const SECOND_WAIT = 200;
const THIRD_WAIT = 400;
const WAITS = { concurrency: CONCURRENCY_WAIT, second: SECOND_WAIT, third: THIRD_WAIT } as const;
const HICCUP_CALLS = 3;
const RETRY_AFTER_S = 2;
const LONG_RETRY_S = 900;
const CAP_MS = 30_000;
const RETRY_MS = 2000;
const THIRD_TRY = 2;

function fake(answer: (c: Call, n: number) => Response | Promise<Response>, calls: Call[] = []) {
  return (async (url: string | URL | Request, init?: RequestInit) => {
    const c = { tool: String(url).split("/").pop()!, body: JSON.parse(String(init?.body ?? "{}")) };
    calls.push(c);
    assert.equal(String((init?.headers as Record<string, string>).Authorization), "Bearer k");
    assert.ok((init?.headers as Record<string, string>)["User-Agent"], "MoltSets refuses a call without a User-Agent");
    return answer(c, calls.length);
  }) as typeof fetch;
}

const PERSON = {
  full_name: "Ava Lind",
  title: "Office Manager",
  seniority: "Manager",
  city: "Austin",
  state: "Texas",
  country: "United States",
  linkedin_url: "https://linkedin.com/in/Ava-Lind/",
  business_email: "Ava@Ferro.com",
  company: { name: "Ferro Dental", size: "11-20", industry: "Health and Pharmaceuticals", website_url: "https://www.ferrodental.com/about" },
  _id: "p_1",
};

test("a hiccup (5xx, the burst guard, a dropped connection) is tried again and then works", async () => {
  const calls: Call[] = [];
  const answers = [err(HTTP.serverError, "internal_error"), err(HTTP.tooMany, "rate_limited")];
  const ms = moltsets({ key: "k", sleep: noWait, fetch: fake((_c, n) => answers[n - 1] ?? ok({ results: [PERSON], total: 1 }), calls) });
  const r = await ms.searchPeople({ title: ["Office Manager"] });
  assert.equal(r.rows.length, 1);
  assert.equal(calls.length, HICCUP_CALLS);

  const drops = { n: 0 };
  const flaky = moltsets({ key: "k", sleep: noWait, fetch: (async (...a: Parameters<typeof fetch>) => (++drops.n < HICCUP_CALLS ? Promise.reject(new TypeError("fetch failed")) : fake(() => ok({ results: [], total: 0 }))(...a))) as typeof fetch });
  assert.deepEqual(await flaky.searchCompanies({ industry: ["Retail"] }), { rows: [], total: 0 });
  assert.equal(drops.n, HICCUP_CALLS);
});

test("the concurrency guard waits one second; other hiccups wait longer each time", async () => {
  const waits: number[] = [];
  const answers = [err(HTTP.tooMany, "search_concurrency_exceeded"), err(HTTP.busy, "internal_error"), err(HTTP.busy, "internal_error")];
  const ms = moltsets({ key: "k", baseWait: BASE_WAIT, sleep: async (w) => void waits.push(w), fetch: fake((_c, n) => answers[n - 1] ?? ok({ results: [], total: 0 })) });
  await ms.searchPeople({ title: ["CEO"] });
  assert.deepEqual(waits, [WAITS.concurrency, WAITS.second, WAITS.third]);
  assert.equal(waitFor(new MoltSetsError("rate_limited", HTTP.tooMany, "x", RETRY_AFTER_S), 0), RETRY_MS, "retry_after wins");
  assert.equal(waitFor(new MoltSetsError("rate_limited", HTTP.tooMany, "x", LONG_RETRY_S), THIRD_TRY), CAP_MS, "never more than 30 seconds");
});

test("a fair-use stop is reported at once with its reset, and never retried", async () => {
  const calls: Call[] = [];
  const ms = moltsets({ key: "k", sleep: noWait, fetch: fake(() => err(HTTP.tooMany, "fair_use_limit_exceeded", FAIR_USE_RESET_S), calls) });
  const e = await ms.searchPeople({ title: ["CEO"] }).catch((x: unknown) => x);
  assert.ok(e instanceof MoltSetsError);
  assert.equal(e.fairUse, true);
  assert.equal(e.retryAfter, FAIR_USE_RESET_S);
  assert.equal(calls.length, 1);
  assert.ok(plainMoltSetsError(e).includes("limit is reached"));
});

test("a bad key, a bad request or no credits is not retried, and says what to do in plain words", async () => {
  const cases = [
    [HTTP.unauthorized, "unauthorized", "isn't set up right"],
    [HTTP.invalid, "invalid_input", "Change a filter"],
    [HTTP.payment, "insufficient_tokens", "out of credits"],
  ] as const;
  await Promise.all(
    cases.map(async ([status, code, said]) => {
      const calls: Call[] = [];
      const ms = moltsets({ key: "k", sleep: noWait, fetch: fake(() => err(status, code), calls) });
      const e = await ms.searchCompanies({ industry: ["Retail"] }).catch((x: unknown) => x);
      assert.ok(e instanceof MoltSetsError && e.code === code);
      assert.equal(calls.length, 1, code);
      assert.ok(plainMoltSetsError(e).includes(said), code);
    }),
  );
  assert.ok(plainMoltSetsError(new Error("boom")).includes("Try again"));
});

test("search pages are at most 25 rows, and rows are read in one shape", async () => {
  const calls: Call[] = [];
  const ms = moltsets({ key: "k", sleep: noWait, fetch: fake(() => ok({ results: [PERSON, { title: "No name" }], total: TOTAL }), calls) });
  const r = await ms.searchPeople({ title: ["Office Manager"] }, TOO_MANY_ROWS);
  assert.equal(calls[0]!.tool, "search_people");
  assert.equal(calls[0]!.body.limit, PAGE_MAX);
  assert.deepEqual(calls[0]!.body.title, ["Office Manager"]);
  assert.equal(r.total, TOTAL);
  assert.equal(r.rows.length, 1, "a row with no name is skipped");
  const p = readPerson(PERSON)!;
  assert.equal(p.key, "p_1");
  assert.equal(p.linkedin, "https://www.linkedin.com/in/ava-lind");
  assert.equal(p.email, "ava@ferro.com");
  assert.deepEqual(p.company, { name: "Ferro Dental", domain: "ferrodental.com", size: "11-20", industry: "Health and Pharmaceuticals" });
  assert.equal(readPerson({ ...PERSON, business_email: "not an email" })!.email, null);
  const c = readCompany({ name: "Acme", domain: "https://www.acme.com/about", employee_range: "11-20", industry: "Retail" })!;
  assert.equal(c.key, "acme.com");
  assert.equal(c.domain, "acme.com");
  assert.equal(readCompany({ industry: "Retail" }), null);
  assert.equal(linkedinUrl("https://example.com"), null);
  assert.equal(bareDomain("https://uk.linkedin.com/company/acme"), null, "LinkedIn is never a company's website");
  assert.equal(bareDomain("localhost"), null);
});
