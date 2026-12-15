// The server sides of issue #120: screenshot_site's call to Cloudflare and how it cuts a tall page into pieces
// (src/lib/sites/screenshotServer.ts), and which visitors count as robots (src/lib/sites/serveServer.ts). A fake fetch
// stands in for Cloudflare. Run with: node --conditions=react-server --test tests/server/*.test.ts (part of npm test).
import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";
import sharp from "sharp";

register("./tsResolve.mjs", import.meta.url);

const { cutPage, screenshotDeps, shotSettings } = await import("../../src/lib/sites/screenshotServer.ts");
const { isBot } = await import("../../src/lib/sites/serveServer.ts");

const PHONE_WIDTH = 390;
const SCREEN = 844;
const TWO = 2;
const THREE = 3;
const RGB = 3;
const TWO_SCREENS = SCREEN * TWO;
const SHORT = 500;
const PHONE_MAX_PIECES = 6;
const VERY_TALL = 15_000;
const DESKTOP_WIDTH = 1280;
const DESKTOP_SCREEN = 800;
const OK = 200;
const SERVER_ERROR = 500;

const picture = (width: number, height: number) => sharp({ create: { width, height, channels: RGB, background: "#f4efe6" } }).jpeg().toBuffer();
const sizeOf = async (b64: string) => sharp(Buffer.from(b64, "base64")).metadata();

test("a short page is one piece; a tall one is cut every two screens, top to bottom, with a cap", async () => {
  const one = await cutPage(await picture(PHONE_WIDTH, SHORT), "phone");
  assert.equal(one.length, 1);
  assert.equal((await sizeOf(one[0])).height, SHORT);
  const three = await cutPage(await picture(PHONE_WIDTH, TWO_SCREENS * TWO + SHORT), "phone");
  assert.deepEqual(
    await Promise.all(three.map(async (p) => (await sizeOf(p)).height)),
    [TWO_SCREENS, TWO_SCREENS, SHORT],
  );
  const capped = await cutPage(await picture(PHONE_WIDTH, VERY_TALL), "phone");
  assert.equal(capped.length, PHONE_MAX_PIECES);
});

test("screenshots are on only with both Cloudflare settings", () => {
  assert.equal(shotSettings({}), null);
  assert.equal(shotSettings({ CLOUDFLARE_ACCOUNT_ID: "abc" }), null);
  assert.deepEqual(shotSettings({ CLOUDFLARE_ACCOUNT_ID: " abc ", CLOUDFLARE_BROWSER_TOKEN: "t" }), { accountId: "abc", token: "t" });
});

test("capture sends the page's HTML to Cloudflare at the device's size, and a failed answer throws", async () => {
  const saved = { ...process.env };
  process.env.CLOUDFLARE_ACCOUNT_ID = "acct";
  process.env.CLOUDFLARE_BROWSER_TOKEN = "dummy-token";
  const sent: { url: string; body: Record<string, unknown>; auth: string }[] = [];
  const tall = await picture(DESKTOP_WIDTH, DESKTOP_SCREEN * THREE);
  let fail = false;
  const send = (async (url: string, init: RequestInit) => {
    sent.push({ url, body: JSON.parse(String(init.body)), auth: new Headers(init.headers).get("authorization") ?? "" });
    if (fail) return new Response("{\"errors\":[\"no\"]}", { status: SERVER_ERROR, headers: { "content-type": "application/json" } });
    return new Response(new Uint8Array(tall), { status: OK, headers: { "content-type": "image/jpeg" } });
  }) as typeof fetch;
  try {
    const deps = screenshotDeps(async () => null, undefined, send);
    assert.equal(deps.ready, true);
    const pieces = await deps.capture("<h1>Hi</h1>", "desktop");
    assert.equal(pieces.length, TWO);
    assert.equal(sent[0].url, "https://api.cloudflare.com/client/v4/accounts/acct/browser-rendering/screenshot");
    assert.equal(sent[0].auth, "Bearer dummy-token");
    assert.equal(sent[0].body.html, "<h1>Hi</h1>");
    assert.deepEqual(sent[0].body.viewport, { width: DESKTOP_WIDTH, height: DESKTOP_SCREEN });
    fail = true;
    await assert.rejects(deps.capture("<h1>Hi</h1>", "phone"), (e: Error) => e.message.startsWith("Cloudflare answered 500"));
  } finally {
    process.env = saved;
  }
});

test("robots and scripts don't count as visits; phones and laptops do", () => {
  [null, "", "Googlebot/2.1 (+http://www.google.com/bot.html)", "curl/8.4.0", "Mozilla/5.0 (X11; Linux x86_64) HeadlessChrome/120.0", "Chrome-Lighthouse"].forEach((ua) => assert.equal(isBot(ua), true, String(ua)));
  ["Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36"].forEach((ua) => assert.equal(isBot(ua), false, ua));
});
