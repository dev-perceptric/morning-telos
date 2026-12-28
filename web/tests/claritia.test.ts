// Sending through Claritia, with Resend for when it can't be reached (src/lib/email.ts), what Claritia tells us back
// (src/lib/claritiaEvents.ts), and the script that sets it up (scripts/emails.sh). Nothing real is called.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { signedByClaritia, undelivered } from "../src/lib/claritiaEvents.ts";
import { CLARITIA_URL, mailSettings, RESEND_URL, sendBuilt } from "../src/lib/email.ts";
import { unsubscribeHeaders } from "../src/lib/unsubscribe.ts";

const MAIL = { subject: "Your link", html: "<p>Hi</p>", text: "Hi" };
const SEND = `${CLARITIA_URL}/api/v1/emails/send`;
type Call = { url: string; auth: string; body: Record<string, unknown> };

function net(answer: (url: string, n: number) => Response | Error) {
  const calls: Call[] = [];
  const fetcher = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), auth: new Headers(init?.headers).get("authorization") ?? "", body: JSON.parse(String(init?.body)) });
    const a = answer(String(url), calls.length);
    if (a instanceof Error) throw a;
    return a;
  }) as typeof fetch;
  return { calls, fetcher };
}
const ok = () => new Response('{"id":"m1"}', { status: 202 });
const BOTH = { CLARITIA_API_KEY: " clr_a ", RESEND_API_KEY: "re_b" };

test("with Claritia's key, an email goes there with its name, keys and unsubscribe link", async () => {
  const n = net(ok);
  const link = unsubscribeHeaders("https://chat.example.test/api/email/unsubscribe?t=x");
  assert.equal(await sendBuilt(["ana@example.com"], MAIL, mailSettings(BOTH, n.fetcher), { group: "lifecycle", idempotencyKey: "k".repeat(300), headers: link, replyTo: "hi@example.com" }), true);
  assert.equal(n.calls.length, 1);
  assert.deepEqual([n.calls[0].url, n.calls[0].auth], [SEND, "Bearer clr_a"]);
  assert.deepEqual(n.calls[0].body, { email: "lifecycle", from_name: "Morning Telos", to: "ana@example.com", ...MAIL, idempotency_key: "k".repeat(200), reply_to: "hi@example.com", headers: link });
});

test("a sign-in email asks for another try when nobody knows whether it went; others don't", async () => {
  const n = net(ok);
  for (const group of ["account", "workspace"] as const) await sendBuilt(["a@example.com"], MAIL, mailSettings(BOTH, n.fetcher), { group });
  assert.deepEqual(n.calls.map((c) => c.body.retry_unclear), [true, undefined]);
});

test("Claritia away: the email goes through Resend, and only to people who don't have it yet", async (t) => {
  t.mock.method(console, "error", () => {});
  for (const away of [() => new Error("ECONNREFUSED"), () => new Response("busy", { status: 503 })]) {
    const n = net((url, i) => (url === SEND && i > 1 ? away() : ok()));
    assert.equal(await sendBuilt(["a@example.com", "b@example.com"], MAIL, mailSettings(BOTH, n.fetcher)), true);
    assert.deepEqual(n.calls.map((c) => c.url), [SEND, SEND, RESEND_URL]);
    assert.deepEqual([n.calls[2].auth, n.calls[2].body.to], ["Bearer re_b", ["b@example.com"]]);
  }
  const alone = net(() => new Error("ECONNREFUSED"));
  await assert.rejects(sendBuilt(["a@example.com"], MAIL, mailSettings({ CLARITIA_API_KEY: "clr_a" }, alone.fetcher)), /ECONNREFUSED/);
  assert.equal(alone.calls.length, 1);
});

test("Claritia saying no is final: Resend never gets around a limit or a pause", async () => {
  for (const status of [400, 403, 429]) {
    const n = net(() => new Response("no", { status }));
    await assert.rejects(sendBuilt(["a@example.com"], MAIL, mailSettings(BOTH, n.fetcher)), new RegExp(`Claritia returned ${status}`));
    assert.equal(n.calls.length, 1);
  }
});

test("without Claritia's key it's Resend, and without either nothing is sent", async () => {
  const n = net(ok);
  assert.equal(await sendBuilt(["a@example.com"], MAIL, mailSettings({ RESEND_API_KEY: "re_b" }, n.fetcher)), true);
  assert.deepEqual(n.calls.map((c) => c.url), [RESEND_URL]);
  assert.equal(await sendBuilt(["a@example.com"], MAIL, mailSettings({}, n.fetcher)), false);
  assert.equal(n.calls.length, 1);
});

test("Claritia's news: signed, recent, and logged without the address", () => {
  const body = '{"type":"email.bounced"}';
  const sign = (t: number, secret = "s") => `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${body}`).digest("hex")}`;
  assert.equal(signedByClaritia(sign(1000), body, "s", 1010), true);
  assert.equal(signedByClaritia(sign(1000), body, "s", 2000), false, "too old");
  assert.equal(signedByClaritia(sign(1000, "x"), body, "s", 1010), false);
  assert.equal(signedByClaritia(sign(1000, ""), body, "", 1010), false, "no secret set up");
  assert.equal(signedByClaritia(null, body, "s"), false);
  const line = undelivered({ type: "email.bounced", data: { id: "m1", email: "account", to: "ana@example.com" } });
  assert.match(line ?? "", /bounced, account, Claritia id m1/);
  assert.ok(!line?.includes("ana@"));
  for (const e of [null, {}, { type: "email.delivered" }]) assert.equal(undelivered(e), null);
});

// The script with a pretend docker and curl on the PATH.
function script(o: { status?: string; env?: string; arg?: string } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "emails-"));
  const at = (f: string) => join(dir, f);
  const tool = (name: string, body: string) => writeFileSync(at(name), `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 });
  tool("docker", `echo "$*" >> ${at("calls")}
case "$*" in
  "ps -q") echo c1 ;;
  inspect*) echo "c1 ghcr.io/x/claritia-intel:latest" ;;
  *"test -f"*) ;;
  *connect*) if [ -f ${at("seen")} ]; then printf 'domain\\tmorningtelos.com\\nready\\tyes\\n'; else touch ${at("seen")}; printf 'zone\\tmorningtelos.com\\nrecord\\tmissing\\tCNAME\\tabc._domainkey\\tabc.dkim.example\\t\\t\\nready\\tno\\n'; fi ;;
  *keys*) printf 'key\\tclr_new\\nsecret\\twhsec_new\\n' ;;
esac`);
  tool("curl", `cat > ${at("auth")}; echo "$*" > ${at("sent")}; printf '{"id":"m1","status":"queued"}\\n${o.status ?? "202"}'`);
  writeFileSync(at("env"), o.env ?? "SUPABASE_URL=https://db\nRESEND_API_KEY=re_b\n", { mode: 0o640 });
  writeFileSync(at("answers"), "you@example.com\n\n");
  const r = spawnSync("bash", ["scripts/emails.sh", ...(o.arg ? [o.arg] : [])], { encoding: "utf8", env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, ENV_FILE: at("env"), EMAILS_ANSWERS: at("answers"), EVERY: "0", CLARITIA_URL: "https://claritia.test" } });
  return { r, read: (f: string) => readFileSync(at(f), "utf8"), mode: () => statSync(at("env")).mode & 0o777 };
}

test("emails.sh lists the DNS records, waits, tests the key and saves it beside the other settings", () => {
  const s = script();
  assert.equal(s.r.status, 0, s.r.stderr);
  assert.match(s.r.stdout, /CNAME[\s\S]*abc\._domainkey[\s\S]*Verified: morningtelos\.com/);
  assert.equal(s.read("env"), "SUPABASE_URL=https://db\nRESEND_API_KEY=re_b\nCLARITIA_WEBHOOK_SECRET=whsec_new\nCLARITIA_API_KEY=clr_new\n");
  assert.equal(s.mode(), 0o640, "the deploy can still read it");
  assert.match(s.read("calls"), /connect Morning Telos you@example\.com meet@morningtelos\.com/);
  assert.match(s.read("calls"), /\/api\/email\/events/);
  assert.equal(s.read("auth"), "Authorization: Bearer clr_new\n");
  assert.ok(!(s.r.stdout + s.r.stderr + s.read("sent")).includes("clr_new"), "the key is never on a screen or a command line");
});

test("emails.sh saves no key that can't send, keeps one that can, and replaces it when asked", () => {
  const bad = script({ status: "403" });
  assert.equal(bad.r.status, 1);
  assert.ok(!bad.read("env").includes("CLARITIA"));
  const env = "CLARITIA_API_KEY=clr_old\nCLARITIA_WEBHOOK_SECRET=whsec_old\n";
  const kept = script({ env });
  assert.equal(kept.read("env"), env);
  assert.equal(kept.read("auth"), "Authorization: Bearer clr_old\n");
  assert.equal(script({ env, arg: "new-keys" }).read("env"), "CLARITIA_WEBHOOK_SECRET=whsec_new\nCLARITIA_API_KEY=clr_new\n");
});

test("the server passes both settings to the app", () => {
  for (const f of ["../deploy/web-compose.yml", "../deploy/deploy-web.sh"]) for (const name of ["CLARITIA_API_KEY", "CLARITIA_WEBHOOK_SECRET"]) assert.ok(readFileSync(f, "utf8").includes(name), `${f} ${name}`);
  execFileSync("bash", ["-n", "scripts/emails.sh"]);
});
