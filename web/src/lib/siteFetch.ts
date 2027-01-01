// Reading a customer's website from our server, safely. The server must never reach its own network or a cloud
// metadata service, whatever address the website or its redirects point to.
// Copied from Arrowsterr's safeFetch.ts and netCheck.ts: every connection, each redirect included, is checked on the
// IP address the name resolves to at connect time, so a DNS answer that changes (rebinding) can't slip past.
// The pieces take their DNS lookup and fetch as arguments, so tests never reach a real website.
import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { isIP } from "node:net";
import { Agent, fetch as undiciFetch } from "undici";

/** Each page: at most 10 seconds and 1 MB. */
export const PAGE_TIMEOUT_MS = 10_000;
export const PAGE_MAX_BYTES = 1_000_000;
const MAX_REDIRECTS = 5;
export const UA = "Mozilla/5.0 (compatible; MorningTelosBot/1.0; +https://morningtelos.com/)";

/**
 * True for addresses we never connect to: this machine (127/8, ::1), private networks (10/8, 172.16/12, 192.168/16,
 * fc00::/7), link-local and cloud metadata (169.254/16, fe80::/10), carrier NAT (100.64/10), benchmark (198.18/15),
 * "this network" (0/8, ::) and multicast or reserved (224/4 and up, ff00::/8). IPv4 inside IPv6 is checked as IPv4
 * (mapped, translated and 6to4 addresses).
 * Anything that isn't an IP address counts as blocked.
 */
export function privateIp(ip: string): boolean {
  const v = ip.trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/%.*$/, "");
  if (isIP(v) === 4) {
    const [a, b] = v.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  if (isIP(v) !== 6) return true;
  // The eight groups, however the address was written.
  const [left, right] = new URL(`http://[${v}]`).hostname.slice(1, -1).split("::").map((s) => (s ? s.split(":") : []));
  const g = [...left, ...(right ? Array<string>(8 - left.length - right.length).fill("0") : []), ...(right ?? [])].map((x) => parseInt(x, 16));
  const v4 = (hi: number, lo: number) => privateIp(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
  const start = g.slice(0, 6).map((n) => n.toString(16)).join(":");
  // ::127.0.0.1, ::ffff:127.0.0.1, ::ffff:0:127.0.0.1 and 64:ff9b::127.0.0.1 (:: and ::1 are in the first).
  if (["0:0:0:0:0:0", "0:0:0:0:0:ffff", "0:0:0:0:ffff:0", "64:ff9b:0:0:0:0"].includes(start)) return v4(g[6], g[7]);
  // 6to4 carries it after 2002, and 64:ff9b:1::/48 is for a private network's own use.
  if (g[0] === 0x2002) return v4(g[1], g[2]);
  if (start.startsWith("64:ff9b:1:")) return true;
  // fc00::/7 (fc and fd), fe80::/10 (fe8 to feb), ff00::/8.
  return /^(fc|fd|fe[89ab]|ff)/.test(v);
}

type LookupCb = (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;
/** A DNS lookup in node's shape, always asked for every address. */
export type Dns = (host: string, cb: (err: NodeJS.ErrnoException | null, addresses: LookupAddress[]) => void) => void;

const systemDns: Dns = (host, cb) => dnsLookup(host, { all: true }, (err, addresses) => cb(err, addresses ?? []));

/**
 * A connect-time lookup that refuses a name when ANY of its addresses is blocked, so a name that answers with a
 * public and a private address can't be raced to the private one. `blocked` is only changed by tests.
 */
export function checkedLookup(dns: Dns = systemDns, blocked: (ip: string) => boolean = privateIp) {
  return (host: string, options: { all?: boolean } | undefined, cb: LookupCb) => {
    const literal = host.replace(/^\[|\]$/g, "");
    const answer = (err: NodeJS.ErrnoException | null, list: LookupAddress[]) => {
      if (err) return cb(err, "", 4);
      const bad = list.find((a) => blocked(a.address));
      if (!list.length || bad) return cb(Object.assign(new Error("That address points to a private network."), { code: "EPRIVATE" }), "", 4);
      if (options?.all) return cb(null, list);
      cb(null, list[0].address, list[0].family);
    };
    if (isIP(literal)) return answer(null, [{ address: literal, family: isIP(literal) }]);
    dns(host, answer);
  };
}

/** An undici agent whose every connection goes through checkedLookup. */
export function safeAgent(dns?: Dns, blocked?: (ip: string) => boolean) {
  return new Agent({ connect: { timeout: PAGE_TIMEOUT_MS, lookup: checkedLookup(dns, blocked) as never } });
}

/** The part of fetch this file uses, so tests can hand in their own. Redirects are always followed by hand. */
export type PageFetch = (
  url: string,
  init: { redirect: "manual"; signal: AbortSignal; headers: Record<string, string> },
) => Promise<{ status: number; headers: { get(name: string): string | null }; body: ReadableStream<Uint8Array> | null }>;
/** The same with a method and a body, for calling a customer's own site API (safeRequest). */
export type SafeFetch = (
  url: string,
  init: { method?: string; redirect: "manual"; signal: AbortSignal; headers: Record<string, string>; body?: string | Uint8Array },
) => ReturnType<PageFetch>;

/** fetch through a safe agent. The default for fetchPage and safeRequest. */
export function safeFetch(agent: Agent = defaultAgent()): SafeFetch {
  return (url, init) => undiciFetch(url, { ...init, dispatcher: agent }) as unknown as ReturnType<PageFetch>;
}
let agent: Agent | null = null;
const defaultAgent = () => (agent ??= safeAgent());

export type Page =
  | { ok: true; url: string; status: number; html: string; cut: boolean }
  /** retryable: a hiccup worth trying again later (timeout, 5xx, 429, connection dropped). */
  | { ok: false; url: string; status: number; error: string; retryable: boolean };

/** Only plain web addresses on the normal ports, and never an IP address we block. */
export function allowedUrl(raw: string): URL | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  if (u.username || u.password) return null;
  if (u.port && u.port !== "80" && u.port !== "443") return null;
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) return null;
  if (isIP(host) && privateIp(host)) return null;
  u.hash = "";
  return u;
}

/** A page's text, in the encoding its first bytes, its content-type header or its own head names. UTF-8 when that's unknown. */
function decodePage(bytes: Buffer, type: string): string {
  const head = bytes.subarray(0, 4096).toString("latin1");
  const bom = head.startsWith("\u00ff\u00fe") ? "utf-16le" : head.startsWith("\u00fe\u00ff") ? "utf-16be" : head.startsWith("\u00ef\u00bb\u00bf") ? "utf-8" : null;
  const named = bom ?? /charset\s*=\s*["']?([\w:-]+)/i.exec(type)?.[1];
  // A head we could read as single bytes isn't UTF-16, whatever it says.
  const said = /<meta\b[^>]*?charset\s*=\s*["']?([\w:-]+)/i.exec(head)?.[1] ?? /^\s*<\?xml\b[^>]*?encoding\s*=\s*["']([\w:-]+)/i.exec(head)?.[1];
  try {
    return new TextDecoder(named ?? (said && !/^utf-?16/i.test(said) ? said : "utf-8")).decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
}

/** Read the body up to max bytes, as bytes. */
async function readBytes(body: ReadableStream<Uint8Array> | null, max: number): Promise<{ bytes: Buffer; cut: boolean }> {
  if (!body) return { bytes: Buffer.alloc(0), cut: false };
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  let cut = false;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    const room = max - size;
    if (value.byteLength >= room) {
      chunks.push(value.subarray(0, room));
      size = max;
      cut = true;
      await reader.cancel().catch(() => {});
      break;
    }
    chunks.push(value);
    size += value.byteLength;
  }
  return { bytes: Buffer.concat(chunks), cut };
}

function failure(url: string, e: unknown): Page {
  const err = e as { code?: string; cause?: { code?: string }; name?: string };
  const code = err?.cause?.code ?? err?.code;
  if (code === "EPRIVATE") return { ok: false, url, status: 0, error: "That address points to a private network.", retryable: false };
  if (code === "ENOTFOUND") return { ok: false, url, status: 0, error: "That website's address doesn't exist.", retryable: false };
  if (err?.name === "TimeoutError" || err?.name === "AbortError") return { ok: false, url, status: 0, error: "The website took too long to answer.", retryable: true };
  return { ok: false, url, status: 0, error: "The website couldn't be reached.", retryable: true };
}

/**
 * GET one web page: redirects followed by hand (each one checked again), 10 seconds, 1 MB. Only HTML or plain
 * text pages are read. Never throws.
 */
export async function fetchPage(url: string, o: { fetch?: PageFetch; timeoutMs?: number; maxBytes?: number } = {}): Promise<Page> {
  const get = o.fetch ?? safeFetch();
  const signal = AbortSignal.timeout(o.timeoutMs ?? PAGE_TIMEOUT_MS);
  let current = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const u = allowedUrl(current);
    if (!u) return { ok: false, url: current, status: 0, error: "That address can't be read.", retryable: false };
    current = u.toString();
    try {
      const res = await get(current, { redirect: "manual", signal, headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5" } });
      const location = res.headers.get("location");
      if (res.status >= 300 && res.status < 400 && location) {
        await res.body?.cancel().catch(() => {});
        current = new URL(location, current).toString();
        continue;
      }
      if (res.status >= 400) {
        await res.body?.cancel().catch(() => {});
        const retryable = res.status === 429 || res.status >= 500;
        return { ok: false, url: current, status: res.status, error: `The website answered with an error (${res.status}).`, retryable };
      }
      const type = (res.headers.get("content-type") ?? "").toLowerCase();
      if (type && !/html|xml|text\/plain/.test(type)) {
        await res.body?.cancel().catch(() => {});
        return { ok: false, url: current, status: res.status, error: "That page isn't a web page.", retryable: false };
      }
      const { bytes, cut } = await readBytes(res.body, o.maxBytes ?? PAGE_MAX_BYTES);
      return { ok: true, url: current, status: res.status, html: decodePage(bytes, type), cut };
    } catch (e) {
      return failure(current, e);
    }
  }
  return { ok: false, url: current, status: 0, error: "The website redirected too many times.", retryable: false };
}

// ─────────────── calling a customer's own site ───────────────

/** What a customer's site answered, or why it couldn't be reached. `reached` is false only when nothing answered. */
export type Answer =
  | { reached: true; url: string; status: number; type: string; body: Buffer; cut: boolean; location: string | null }
  | { reached: false; url: string; status: 0; error: string; retryable: boolean };

export type RequestOpts = {
  method?: string;
  headers?: Record<string, string>;
  body?: string | Uint8Array;
  fetch?: SafeFetch;
  timeoutMs?: number;
  maxBytes?: number;
  /** Follow redirects by hand, each checked again. Only for calls that carry no login: a login never follows one. */
  follow?: boolean;
};

/**
 * One call to a customer's own site (a page to read): https on the normal port only, never a
 * private address (checked here and again on the IP it connects to, by safeFetch), 15 seconds and 2 MB unless
 * asked otherwise. A call with an Authorization header never follows a redirect, so the login can't be sent on to
 * another address; the redirect comes back as the answer. Never throws.
 */
export async function safeRequest(url: string, o: RequestOpts = {}): Promise<Answer> {
  const send = o.fetch ?? safeFetch();
  const signal = AbortSignal.timeout(o.timeoutMs ?? 15_000);
  const headers = { "User-Agent": UA, ...(o.headers ?? {}) };
  const follow = o.follow === true && !Object.keys(headers).some((k) => k.toLowerCase() === "authorization");
  let current = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const u = allowedUrl(current);
    if (!u || u.protocol !== "https:") return { reached: false, url: current, status: 0, error: "That address can't be used. It must start with https://.", retryable: false };
    current = u.toString();
    try {
      const res = await send(current, { method: o.method ?? "GET", redirect: "manual", signal, headers, ...(o.body !== undefined ? { body: o.body } : {}) });
      const location = res.headers.get("location");
      if (follow && res.status >= 300 && res.status < 400 && location) {
        await res.body?.cancel().catch(() => {});
        current = new URL(location, current).toString();
        continue;
      }
      const { bytes, cut } = await readBytes(res.body, o.maxBytes ?? 2 * 1024 * 1024);
      return { reached: true, url: current, status: res.status, type: (res.headers.get("content-type") ?? "").toLowerCase(), body: bytes, cut, location };
    } catch (e) {
      const f = failure(current, e);
      return { reached: false, url: current, status: 0, error: f.ok ? "" : f.error, retryable: f.ok ? false : f.retryable };
    }
  }
  return { reached: false, url: current, status: 0, error: "The website redirected too many times.", retryable: false };
}
