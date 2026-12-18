// Connecting LinkedIn (ported from Omniscient's tests/server/linkedin.test.ts; 043): the cookie checks, the sealed jar,
// which static IP a person gets (nearest country, 30-minute holds, 30-day rest, never shared), what LinkedIn's answers
// mean, the /me read, the connect itself with LinkedIn faked, the connect and disconnect routes, the live switch and
// the staff console's LinkedIn IPs. Nothing here reaches LinkedIn.
// Run with: node --conditions=react-server --test tests/server/*.test.ts (part of npm test).

import { randomBytes } from "node:crypto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import type { SupabaseClient } from "@supabase/supabase-js";
import { fakeDb } from "./fakeDb.ts";
import { auth } from "./stubs/serverAuth.ts";

register("./tsResolve.mjs", import.meta.url);
const { checkSession, cleanTimeZone, cleanUserAgent, csrfToken, mergeSetCookies } = await import("../../src/lib/linkedin/cookies.ts");
const { errorKindOf, LinkedInError } = await import("../../src/lib/linkedin/errors.ts");
const { sealReady, sealSession, unsealSession } = await import("../../src/lib/linkedin/seal.ts");
const { HOLD_MS, REST_MS, holdProxy, isFree, poolMode, proxyUrlFor, rankProxies, requestCountry } = await import("../../src/lib/linkedin/proxyPool.ts");
const { countryDistanceKm } = await import("../../src/lib/linkedin/countries.ts");
const { getMe, mapMe, voyagerGet } = await import("../../src/lib/linkedin/transport.ts");
const { ConnectError, connectLinkedIn } = await import("../../src/lib/linkedin/connect.ts");
const { linkedinLiveEnv, sendsForReal } = await import("../../src/lib/linkedin/live.ts");

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 Chrome/131.0 Safari/537.36";
const KEY_BYTES = 32;
const KEYS = `t1:${randomBytes(KEY_BYTES).toString("base64")}`;
const ENV = { NODE_ENV: "test", SEALING_KEYS: KEYS } as NodeJS.ProcessEnv;
const POOL_ENV = { ...ENV, LINKEDIN_ISP_PROXY_URL: "http://u:p@{host}:{port}" } as NodeJS.ProcessEnv;
const HTTP = { ok: 200, redirect: 302, badRequest: 400, unauthorized: 401, forbidden: 403, conflict: 409, tooMany: 429, serverError: 500, unavailable: 503, blocked: 999 } as const;
const SECOND_MS = 1000;
const LI_AT_TOO_LONG = 8193;
const NOT_A_STRING = 5;
const HALF = 2;
const TWICE = 2;
const THRICE = 3;
const PORT_A = 8001;
const PORT_B = 9000;
const PORT_ADDED = 8080;
const NOT_FOUND = 404;
const TOO_LARGE = 413;
const NOW = Date.parse("2026-12-17T12:00:00Z");
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const ip = (id: string, country: string, extra: Record<string, unknown> = {}) => ({ id, host: `h-${id}`, port: Number(id.slice(1)) || 1, country, held_until: null, held_by: null, released_at: null, account_id: null, ...extra });

test("cookies: li_at and JSESSIONID are checked, JSESSIONID is kept quoted, and the csrf token is bare", () => {
  const ok = checkSession({ li_at: " AQEDARx-abc ", jsessionid: "ajax:123456" });
  assert.ok(ok.ok);
  if (ok.ok) {
    assert.deepEqual(ok.jar, { li_at: "AQEDARx-abc", JSESSIONID: '"ajax:123456"' });
    assert.equal(csrfToken(ok.jar), "ajax:123456");
  }
  assert.ok(checkSession({ li_at: "x", jsessionid: '"ajax:1_a-b"' }).ok, "quoted is fine");
  assert.equal(checkSession({ li_at: "a; b=c", jsessionid: "ajax:1" }).ok, false, "a ; would start another cookie");
  assert.equal(checkSession({ li_at: "a\r\nx: y", jsessionid: "ajax:1" }).ok, false, "no header injection");
  assert.equal(checkSession({ li_at: "x".repeat(LI_AT_TOO_LONG), jsessionid: "ajax:1" }).ok, false, "too long");
  assert.equal(checkSession({ li_at: "x", jsessionid: "123" }).ok, false, "JSESSIONID starts with ajax:");
  assert.equal(checkSession({ li_at: "", jsessionid: "ajax:1" }).ok, false);
  assert.equal(checkSession({ li_at: NOT_A_STRING, jsessionid: "ajax:1" }).ok, false);
  assert.equal(cleanUserAgent(UA), UA);
  assert.equal(cleanUserAgent("curl/8.0"), null);
  assert.equal(cleanTimeZone("Europe/London"), "Europe/London");
  assert.equal(cleanTimeZone("../../etc"), "UTC");
});

test("cookies LinkedIn rotates are merged; a cleared li_at leaves the jar without it", () => {
  const jar = { li_at: "a", JSESSIONID: '"ajax:1"' };
  assert.equal(mergeSetCookies(jar, ["li_at=a; Path=/"]), null, "nothing changed");
  assert.deepEqual(mergeSetCookies(jar, ["lidc=x; Path=/"]), { ...jar, lidc: "x" });
  assert.deepEqual(mergeSetCookies(jar, ['li_at=""; Max-Age=0']), { JSESSIONID: '"ajax:1"' });
  assert.deepEqual(mergeSetCookies(jar, ["li_at=b; Expires=Thu, 01 Jan 1970 00:00:00 GMT"]), { JSESSIONID: '"ajax:1"' });
});

test("the sealed jar opens with the same key and for the same account only, and never shows the cookie", () => {
  const jar = { li_at: "secret-li-at", JSESSIONID: '"ajax:9"' };
  const sealed = sealSession(jar, "acc-1", ENV);
  assert.ok(!sealed.includes("secret-li-at"));
  assert.deepEqual(unsealSession(sealed, "acc-1", ENV), jar);
  assert.notEqual(sealSession(jar, "acc-1", ENV), sealed, "a fresh IV every time");
  assert.throws(() => unsealSession(sealed, "acc-2", ENV), "sealed for another account");
  assert.throws(() => unsealSession(sealed, "acc-1", { SEALING_KEYS: `t1:${randomBytes(KEY_BYTES).toString("base64")}` } as NodeJS.ProcessEnv), "another key");
  assert.equal(sealReady(ENV), true);
  assert.equal(sealReady({} as NodeJS.ProcessEnv), false);
});

test("IPs: never one an account has, another rep's live hold, or one resting; nearest country first", () => {
  assert.ok(countryDistanceKm("GB", "FR") < countryDistanceKm("GB", "US"));
  assert.equal(countryDistanceKm("GB", "ZZ"), Infinity);
  const rows = [
    ip("p1", "US"),
    ip("p2", "FR"),
    ip("p3", "GB", { account_id: "acc" }),
    ip("p4", "GB", { held_until: new Date(NOW + HOLD_MS / HALF).toISOString(), held_by: "other" }),
    ip("p5", "GB", { released_at: ago(REST_MS - SECOND_MS) }),
    ip("p6", "DE", { released_at: ago(REST_MS + SECOND_MS) }),
    ip("p7", "GB", { held_until: ago(SECOND_MS), held_by: "other" }),
  ];
  assert.deepEqual(rankProxies(rows, "me", "GB", NOW).map((p) => p.id), ["p7", "p2", "p6", "p1"]);
  assert.ok(isFree(ip("p8", "GB", { held_until: new Date(NOW + SECOND_MS).toISOString(), held_by: "me" }), "me", NOW), "my own hold is mine again");
  assert.equal(isFree(rows[4]!, "me", NOW), false, "resting");
  // Within one country: never used before rested longest.
  const same = [ip("p9", "FR", { released_at: ago(REST_MS * THRICE) }), ip("p10", "FR"), ip("p11", "FR", { released_at: ago(REST_MS * TWICE) })];
  assert.deepEqual(rankProxies(same, "me", "FR", NOW).map((p) => p.id), ["p10", "p9", "p11"]);
  assert.deepEqual(rankProxies([rows[2]!, rows[3]!, rows[4]!], "me", "GB", NOW), [], "none free: refused, never shared");
});

test("holding an IP: the next one is tried when another connect got there first, and a full pool gives null", async () => {
  const taken = new Set(["p2"]);
  const db = fakeDb();
  db.rpcs.linkedin_proxy_hold = (a) => !taken.has(a.p_proxy as string);
  db.tables.linkedin_proxies = [ip("p1", "US"), ip("p2", "FR"), ip("p3", "GB", { account_id: "x" })];
  const got = await holdProxy(db as unknown as SupabaseClient, "me", "GB");
  assert.equal(got?.id, "p1");
  taken.add("p1");
  const original = console.error;
  console.error = () => undefined;
  assert.equal(await holdProxy(db as unknown as SupabaseClient, "me", "GB"), null);
  console.error = original;
});

test("the proxy URL comes from the template; production never goes direct", () => {
  assert.equal(proxyUrlFor({ host: "1.2.3.4", port: PORT_A }, POOL_ENV), `http://u:p@1.2.3.4:${PORT_A}`);
  assert.equal(proxyUrlFor(null, ENV), undefined, "direct outside production with no pool");
  assert.throws(() => proxyUrlFor(null, { NODE_ENV: "production" } as NodeJS.ProcessEnv), (e: unknown) => e instanceof LinkedInError && e.kind === "unconfigured");
  assert.throws(() => proxyUrlFor({ host: "h", port: 1 }, ENV), (e: unknown) => e instanceof LinkedInError && e.kind === "unconfigured", "an IP but no template");
  assert.equal(poolMode(POOL_ENV), "pool");
  assert.equal(poolMode({ NODE_ENV: "production" } as NodeJS.ProcessEnv), "unconfigured");
  assert.equal(requestCountry(new Headers({ "cf-ipcountry": "de" }), ENV), "DE");
  assert.equal(requestCountry(new Headers({ "cf-ipcountry": "XX" }), { LINKEDIN_PROXY_COUNTRY: "fr" } as NodeJS.ProcessEnv), "FR");
  assert.equal(requestCountry(new Headers(), {} as NodeJS.ProcessEnv), "GB");
});

test("LinkedIn's answers: signed out and csrf mean reconnect, a security check or 999 means restricted", () => {
  assert.equal(errorKindOf(HTTP.unauthorized, null, ""), "reconnect");
  assert.equal(errorKindOf(HTTP.forbidden, null, "CSRF check failed"), "reconnect");
  assert.equal(errorKindOf(HTTP.forbidden, null, "Forbidden"), "failed");
  assert.equal(errorKindOf(HTTP.redirect, "https://www.linkedin.com/login?x", ""), "reconnect");
  assert.equal(errorKindOf(HTTP.redirect, "/uas/login", ""), "reconnect");
  assert.equal(errorKindOf(HTTP.redirect, "https://www.linkedin.com/checkpoint/challenge", ""), "restricted");
  assert.equal(errorKindOf(HTTP.redirect, "/feed/", ""), "failed");
  assert.equal(errorKindOf(HTTP.tooMany, null, ""), "rate_limited");
  assert.equal(errorKindOf(HTTP.blocked, null, ""), "restricted");
  assert.equal(errorKindOf(HTTP.serverError, null, "li_at=secret"), "failed");
  assert.ok(!new LinkedInError("failed", HTTP.serverError).message.includes("secret"));
});

const ME = {
  data: { "*miniProfile": "urn:li:fs_miniProfile:ACoAAB1" },
  included: [{ entityUrn: "urn:li:fs_miniProfile:ACoAAB1", $type: "com.linkedin.voyager.identity.shared.MiniProfile", firstName: "Dana", lastName: "Demo", publicIdentifier: "danademo" }],
};

test("/me: the member id, name and profile from the MiniProfile; sent with the browser's headers through the IP", async () => {
  assert.deepEqual(mapMe(ME), { memberId: "ACoAAB1", name: "Dana Demo", publicIdentifier: "danademo", profileUrl: "https://www.linkedin.com/in/danademo" });
  assert.equal(mapMe({ data: {} }), null);
  const seen: { url: string; init: Record<string, unknown> }[] = [];
  const fetcher = async (url: string, init: Record<string, unknown>) => (seen.push({ url, init }), Response.json(ME));
  const s = { jar: { li_at: "a", JSESSIONID: '"ajax:7"' }, userAgent: UA, timeZone: "Europe/London", proxy: { id: "p1", host: "1.2.3.4", port: PORT_B, country: "GB" } };
  const { me } = await getMe(s, { fetcher, env: POOL_ENV });
  assert.equal(me.memberId, "ACoAAB1");
  assert.equal(seen[0]!.url, "https://www.linkedin.com/voyager/api/me");
  const h = seen[0]!.init.headers as Record<string, string>;
  assert.equal(h["csrf-token"], "ajax:7");
  assert.equal(h["user-agent"], UA);
  assert.equal(h.cookie, 'li_at=a; JSESSIONID="ajax:7"');
  assert.equal(seen[0]!.init.redirect, "manual");
  assert.ok(seen[0]!.init.dispatcher, "through the IP's proxy");
  assert.ok(h["x-li-track"]!.includes("Europe/London"));
});

test("/me failures carry only a kind: a redirect to sign-in, a 401, a cleared li_at, a refused connection", async () => {
  const s = { jar: { li_at: "a", JSESSIONID: '"ajax:7"' }, userAgent: UA, timeZone: "UTC", proxy: null };
  const kind = async (fetcher: (u: string, i: Record<string, unknown>) => Promise<Response>) => {
    try {
      await voyagerGet(s, "/me", { fetcher, env: ENV });
      return "ok";
    } catch (e) {
      return e instanceof LinkedInError ? e.kind : "other";
    }
  };
  assert.equal(await kind(async () => new Response(null, { status: HTTP.redirect, headers: { location: "https://www.linkedin.com/login" } })), "reconnect");
  assert.equal(await kind(async () => new Response("no", { status: HTTP.unauthorized })), "reconnect");
  assert.equal(await kind(async () => new Response("{}", { status: HTTP.ok, headers: { "set-cookie": 'li_at=""; Max-Age=0' } })), "reconnect");
  assert.equal(await kind(async () => Promise.reject(Object.assign(new Error("x"), { cause: { code: "ECONNREFUSED" } }))), "unreachable");
  assert.equal(await kind(async () => Promise.reject(new Error("timeout"))), "failed");
});

/** A database with the 213 functions faked: holds, releases and the save. */
function connectDb() {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const db = fakeDb();
  db.rpcs.linkedin_proxy_hold = (a) => (calls.push({ name: "hold", args: a }), true);
  db.rpcs.linkedin_proxy_release = (a) => (calls.push({ name: "release", args: a }), null);
  db.rpcs.linkedin_account_save = (a) => {
    calls.push({ name: "save", args: a });
    return a.p_account;
  };
  // The database refuses a LinkedIn a teammate connected (213) with an error, not a throw.
  const rpc = db.rpc;
  const refusing = {
    ...db,
    rpc: async (name: string, args: Record<string, unknown>) =>
      name === "linkedin_account_save" && args.p_member_id === "TAKEN" ? (calls.push({ name: "save", args }), { data: null, error: { message: "A teammate already connected this LinkedIn" } }) : rpc(name, args),
  };
  db.tables.linkedin_proxies = [ip("p1", "GB"), ip("p2", "US")];
  db.tables.linkedin_accounts = [];
  return { db: refusing, calls };
}
const good = { li_at: "AQED-secret", jsessionid: "ajax:42", userAgent: UA, timeZone: "Europe/London" };
const probeOk = async (s: { jar: Record<string, string> }) => ({ me: { memberId: "ACoAAB1", name: "Dana Demo", publicIdentifier: "danademo", profileUrl: "https://www.linkedin.com/in/danademo" }, jar: s.jar });

test("connect: holds the nearest IP, checks /me through it, and saves the sealed jar with the account", async () => {
  const { db, calls } = connectDb();
  let probedThrough: unknown = null;
  const done = await connectLinkedIn(db as unknown as SupabaseClient, {
    ws: "w1", userId: "u1", input: good, country: "GB", env: POOL_ENV,
    probe: async (s) => ((probedThrough = s.proxy), probeOk(s)),
  });
  const save = calls.find((c) => c.name === "save")!.args;
  assert.deepEqual(done, { accountId: save.p_account, name: "Dana Demo", profileUrl: "https://www.linkedin.com/in/danademo" });
  assert.equal((probedThrough as { id: string }).id, "p1");
  assert.equal(save.p_proxy, "p1");
  assert.equal(save.p_member_id, "ACoAAB1");
  assert.equal(save.p_timezone, "Europe/London");
  assert.ok(!String(save.p_sealed).includes("AQED-secret"), "the cookie is sealed");
  assert.deepEqual(unsealSession(String(save.p_sealed), String(save.p_account), POOL_ENV), { li_at: "AQED-secret", JSESSIONID: '"ajax:42"' });
  assert.ok(!calls.some((c) => c.name === "release"), "the IP it used is kept");
});

test("connect: a reconnect keeps the account's own IP and holds no other", async () => {
  const { db, calls } = connectDb();
  db.tables.linkedin_accounts = [{ id: "acc-1", workspace_id: "w1", user_id: "u1", member_id: "ACoAAB1", status: "reconnect", proxy_id: "p2" }];
  db.tables.linkedin_proxies = [ip("p1", "GB"), ip("p2", "US", { account_id: "acc-1" })];
  let through: unknown = null;
  await connectLinkedIn(db as unknown as SupabaseClient, { ws: "w1", userId: "u1", input: good, country: "GB", env: POOL_ENV, probe: async (s) => ((through = s.proxy), probeOk(s)) });
  assert.equal((through as { id: string }).id, "p2");
  assert.ok(!calls.some((c) => c.name === "hold"));
  const save = calls.find((c) => c.name === "save")!.args;
  assert.equal(save.p_proxy, null);
  assert.equal(save.p_account, "acc-1", "sealed for the account it already has");
  assert.equal(unsealSession(String(save.p_sealed), "acc-1", POOL_ENV).li_at, "AQED-secret");
});

test("connect: bad cookies, no free IP, LinkedIn saying no, or a teammate's LinkedIn are refused; a held IP goes back", async () => {
  const run = async (o: { input?: object; env?: NodeJS.ProcessEnv; probe?: (s: never) => Promise<never>; prep?: (d: ReturnType<typeof connectDb>) => void }) => {
    const c = connectDb();
    o.prep?.(c);
    const warn = console.warn;
    const err = console.error;
    console.warn = () => undefined;
    console.error = () => undefined;
    try {
      await connectLinkedIn(c.db as unknown as SupabaseClient, { ws: "w1", userId: "u1", input: { ...good, ...o.input }, country: "GB", env: o.env ?? POOL_ENV, probe: (o.probe as never) ?? probeOk });
      return { status: HTTP.ok, message: "", calls: c.calls };
    } catch (e) {
      assert.ok(e instanceof ConnectError, String(e));
      assert.ok(!e.message.includes("AQED-secret"), "never the cookie");
      return { status: e.status, message: e.message, calls: c.calls };
    } finally {
      console.warn = warn;
      console.error = err;
    }
  };
  assert.equal((await run({ input: { jsessionid: "nope" } })).status, HTTP.badRequest);
  assert.equal((await run({ input: { userAgent: "curl/8" } })).status, HTTP.badRequest);
  assert.equal((await run({ env: { NODE_ENV: "production", SEALING_KEYS: KEYS } as NodeJS.ProcessEnv })).status, HTTP.unavailable, "production with no IPs set up");
  assert.equal((await run({ env: { LINKEDIN_ISP_PROXY_URL: "http://u:p@{host}:{port}" } as NodeJS.ProcessEnv })).status, HTTP.serverError, "no sealing keys");
  const full = await run({ prep: (c) => Object.assign(c.db.tables, { linkedin_proxies: [ip("p1", "GB", { account_id: "x" })] }) });
  assert.equal(full.status, HTTP.unavailable);
  assert.ok(full.message.includes("No free IP"));
  const refused = await run({ probe: async () => Promise.reject(new LinkedInError("reconnect", HTTP.unauthorized)) });
  assert.equal(refused.status, HTTP.badRequest);
  assert.deepEqual(refused.calls.find((c) => c.name === "release")?.args, { p_proxy: "p1", p_user: "u1" }, "the held IP went back");
  const teammate = await run({ probe: async (s: { jar: Record<string, string> }) => ({ me: { memberId: "TAKEN", name: "X", publicIdentifier: null, profileUrl: null }, jar: s.jar }) as never });
  assert.equal(teammate.status, HTTP.conflict);
  assert.ok(teammate.message.includes("teammate"));
  assert.ok(teammate.calls.some((c) => c.name === "release"));
  const direct = await run({ env: ENV });
  assert.equal(direct.status, HTTP.ok, "outside production with no pool, it calls directly");
  assert.ok(!direct.calls.some((c) => c.name === "hold"));
});

test("the live switch: both LINKEDIN_LIVE and the workspace's switch, off by default", () => {
  assert.equal(linkedinLiveEnv({} as NodeJS.ProcessEnv), false);
  assert.equal(linkedinLiveEnv({ LINKEDIN_LIVE: "true" } as NodeJS.ProcessEnv), true);
  assert.equal(sendsForReal(true, {} as NodeJS.ProcessEnv), false);
  assert.equal(sendsForReal(false, { LINKEDIN_LIVE: "1" } as NodeJS.ProcessEnv), false);
  assert.equal(sendsForReal(true, { LINKEDIN_LIVE: "1" } as NodeJS.ProcessEnv), true);
});

// ------------------------------------------------------------------ the routes

const WS = "11111111-2222-4333-8444-555555555555";
const APP = "http://app.test";
const connectRoute = await import("../../src/app/api/linkedin/connect/route.ts");
const disconnectRoute = await import("../../src/app/api/linkedin/disconnect/route.ts");

const post = (path: string, user: string | null, body: unknown, origin: string | null = APP) =>
  new Request(`${APP}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(user ? { authorization: `Bearer ${user}` } : {}), ...(origin ? { origin } : {}) },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
const answer = async (r: Response) => ({ status: r.status, body: (await r.json()) as Record<string, unknown> });

test("connect route: only from the app's own page, editors and up, bad cookies refused, never echoed", async () => {
  const db = fakeDb();
  auth.db = db;
  auth.roles.set(`ed:${WS}`, "editor");
  auth.roles.set(`vw:${WS}`, "viewer");
  const saved = { ...process.env };
  Object.assign(process.env, { SEALING_KEYS: KEYS, LINKEDIN_ISP_PROXY_URL: "http://u:p@{host}:{port}" });
  try {
    const body = { workspaceId: WS, ...good };
    assert.equal((await connectRoute.POST(post("/api/linkedin/connect", "ed", body, "https://evil.test"))).status, HTTP.forbidden, "another site");
    assert.equal((await connectRoute.POST(post("/api/linkedin/connect", "ed", body, null))).status, HTTP.forbidden, "no origin");
    assert.equal((await connectRoute.POST(post("/api/linkedin/connect", null, body))).status, HTTP.unauthorized);
    assert.equal((await connectRoute.POST(post("/api/linkedin/connect", "vw", body))).status, HTTP.forbidden, "viewers can't connect");
    const bad = await answer(await connectRoute.POST(post("/api/linkedin/connect", "ed", { ...body, jsessionid: "nope" })));
    assert.equal(bad.status, HTTP.badRequest);
    assert.ok(!JSON.stringify(bad.body).includes("AQED-secret"));
    // A good paste with no free IP: refused before anything reaches LinkedIn.
    db.tables.linkedin_proxies = [];
    db.tables.linkedin_accounts = [];
    const err = console.error;
    console.error = () => undefined;
    const full = await answer(await connectRoute.POST(post("/api/linkedin/connect", "ed", body)));
    console.error = err;
    assert.equal(full.status, HTTP.unavailable);
    assert.ok(String(full.body.error).includes("No free IP"));
    assert.equal((await connectRoute.POST(post("/api/linkedin/connect", "ed", "x".repeat(LI_AT_TOO_LONG * TWICE)))).status, TOO_LARGE);
  } finally {
    process.env = saved;
  }
});

test("disconnect route: the database decides who may; an account in another workspace isn't found", async () => {
  const db = fakeDb();
  auth.db = db;
  auth.roles.set(`ed:${WS}`, "editor");
  db.tables.linkedin_accounts = [{ id: "acc-1", workspace_id: WS }, { id: "acc-2", workspace_id: "other" }];
  const asked: unknown[] = [];
  let refuse = false;
  db.rpcs.linkedin_account_disconnect = (a) => {
    asked.push(a.p_account);
    if (refuse) throw new Error("Only the person who connected this LinkedIn, or an admin, can disconnect it");
    return null;
  };
  // The fake rpc throws; the real one answers with an error. Turn a throw into that answer.
  const rpc = db.rpc;
  db.rpc = async (name: string, args: Record<string, unknown> = {}) => {
    try {
      return await rpc(name, args);
    } catch (e) {
      return { data: null, error: { message: (e as Error).message } };
    }
  };
  assert.equal((await disconnectRoute.POST(post("/api/linkedin/disconnect", "ed", { workspaceId: WS, accountId: "acc-1" }, "https://evil.test"))).status, HTTP.forbidden);
  assert.equal((await disconnectRoute.POST(post("/api/linkedin/disconnect", "ed", { workspaceId: WS, accountId: "acc-2" }))).status, NOT_FOUND);
  assert.equal((await disconnectRoute.POST(post("/api/linkedin/disconnect", "ed", { workspaceId: WS, accountId: "acc-1" }))).status, HTTP.ok);
  refuse = true;
  const no = await answer(await disconnectRoute.POST(post("/api/linkedin/disconnect", "ed", { workspaceId: WS, accountId: "acc-1" })));
  assert.equal(no.status, HTTP.forbidden);
  assert.ok(String(no.body.error).includes("or an admin"));
  assert.deepEqual(asked, ["acc-1", "acc-1"]);
});

// ------------------------------------------------------------------ the staff console's IPs

const { ipState, linkedinIpRoute, readIp, IP_MESSAGES } = await import("../../src/lib/linkedin/staffIps.ts");

test("staff IPs: host, port and country checked; what each IP is doing; add and remove answers", async () => {
  assert.deepEqual(readIp({ host: " 203.0.113.7 ", port: "8080", country: "gb" }), { ok: true, host: "203.0.113.7", port: PORT_ADDED, country: "GB" });
  assert.equal(readIp({ host: "u:p@evil", port: "1", country: "GB" }).ok, false);
  assert.equal(readIp({ host: "x/y", port: "1", country: "GB" }).ok, false);
  assert.equal(readIp({ host: "1.2.3.4", port: "70000", country: "GB" }).ok, false);
  assert.equal(readIp({ host: "1.2.3.4", port: "80a", country: "GB" }).ok, false);
  assert.equal(readIp({ host: "1.2.3.4", port: "80", country: "ZZ" }).ok, false);
  const row = (o: Record<string, unknown>) => ({ id: "p", host: "h", port: 1, country: "GB", account_id: null, held_until: null, released_at: null, created_at: ago(0), ...o });
  assert.equal(ipState(row({}), NOW).state, "free");
  assert.equal(ipState(row({ account_id: "a" }), NOW).state, "in use");
  assert.equal(ipState(row({ held_until: new Date(NOW + SECOND_MS).toISOString() }), NOW).state, "held");
  const resting = ipState(row({ released_at: ago(SECOND_MS) }), NOW);
  assert.equal(resting.state, "resting");
  assert.equal(resting.restsUntil, new Date(NOW - SECOND_MS + REST_MS).toISOString());
  assert.equal(ipState(row({ released_at: ago(REST_MS + SECOND_MS) }), NOW).state, "free");

  const who = { userId: "s1", email: "vin@morningtelos.com" };
  const added: unknown[] = [];
  const deps = {
    now: () => NOW,
    list: async () => [row({ id: "a" }), row({ id: "b", account_id: "x" })],
    add: async (_w: unknown, ip: { host: string }) => (ip.host === "dup.example" ? null : (added.push(ip), { id: "n" })),
    remove: async (_w: unknown, id: string) => (id === "11111111-2222-4333-8444-555555555555" ? { id } : null),
  };
  const list = await linkedinIpRoute("linkedin_ips", {}, who, deps);
  assert.equal(list.body.free, 1);
  assert.equal((await linkedinIpRoute("linkedin_ip_add", { host: "bad host", port: "1", country: "GB" }, who, deps)).body.error, IP_MESSAGES.host);
  assert.equal((await linkedinIpRoute("linkedin_ip_add", { host: "dup.example", port: "1", country: "GB" }, who, deps)).status, HTTP.conflict);
  assert.equal((await linkedinIpRoute("linkedin_ip_add", { host: "isp.example", port: "8080", country: "US" }, who, deps)).status, HTTP.ok);
  assert.deepEqual(added, [{ host: "isp.example", port: PORT_ADDED, country: "US" }]);
  assert.equal((await linkedinIpRoute("linkedin_ip_remove", { id: "p1" }, who, deps)).status, NOT_FOUND);
  assert.equal((await linkedinIpRoute("linkedin_ip_remove", { id: WS }, who, deps)).status, HTTP.ok);
});
