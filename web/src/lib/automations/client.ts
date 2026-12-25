// Calls to our own self-hosted Activepieces (Community Edition 0.95.0, deploy/web-compose.yml). It is reached only on
// the private Docker network, at ACTIVEPIECES_URL, like http://activepieces:80. Request shapes were checked against
// Activepieces 0.95.0's own source (packages/core/execution/src/lib/flows, packages/server/api/src/app) and a running
// copy of it.
// Pure: the network comes in as deps, so tests use a fake fetch. Not "server-only".

export type ApNet = { fetch?: typeof fetch; timeoutMs?: number };
export type ApRequest = { method: "GET" | "POST" | "DELETE"; path: string; token?: string; query?: Record<string, string | number | undefined>; headers?: Record<string, string>; json?: unknown };

/** How long one call may take before it counts as not answered. */
const DEFAULT_TIMEOUT_MS = 30_000;
/** The longest error text kept from Activepieces. */
const MAX_ERROR = 500;
/** The longest network error text kept. */
const MAX_NET_ERROR = 200;
const NO_CONTENT = 204;
/** Activepieces' own shortest password. */
export const MIN_PASSWORD = 8;

/** Something Activepieces said no to, with its HTTP status and its error code (like AUTHORIZATION). */
export class ApError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/**
 * Trailing slashes on an address. Matches the "//" in "http://ap:80//", and nothing in "http://ap:80".
 * https://regex101.com/?flavor=javascript&regex=%5C%2F%2B%24&testString=http%3A%2F%2Fap%3A80%2F%2F%0Ahttp%3A%2F%2Fap%3A80
 */
const TRAILING_SLASHES = /\/+$/;

function errorOf(status: number, body: unknown): ApError {
  const b = obj(body);
  const params = obj(b.params);
  const code = str(b.code) || `HTTP_${status}`;
  const message = str(params.message) || str(b.message) || code;
  return new ApError(status, code, message.slice(0, MAX_ERROR));
}

const parse = (text: string): unknown => {
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return text;
  }
};

/** Activepieces' answer to a request, or an ApError. 204 is null. */
export async function apCall(base: string, req: ApRequest, net: ApNet = {}): Promise<unknown> {
  const url = new URL(`${base.replace(TRAILING_SLASHES, "")}/api${req.path}`);
  Object.entries(req.query ?? {})
    .filter(([, v]) => v !== undefined)
    .forEach(([k, v]) => url.searchParams.set(k, String(v)));
  const headers: Record<string, string> = { ...req.headers, accept: "application/json", ...(req.token ? { authorization: `Bearer ${req.token}` } : {}), ...(req.json === undefined ? {} : { "content-type": "application/json" }) };
  let res: Response;
  try {
    res = await (net.fetch ?? fetch)(url, { method: req.method, headers, body: req.json === undefined ? undefined : JSON.stringify(req.json), signal: AbortSignal.timeout(net.timeoutMs ?? DEFAULT_TIMEOUT_MS), redirect: "error" });
  } catch (e) {
    throw new ApError(0, "UNREACHABLE", `Activepieces didn't answer: ${String((e as Error)?.message ?? e).slice(0, MAX_NET_ERROR)}`);
  }
  if (res.status === NO_CONTENT) return null;
  const body = parse(await res.text());
  if (!res.ok) throw errorOf(res.status, body);
  return body;
}

/**
 * A plain http(s) address with no path. Matches "http://activepieces:80", rejects "http://ap/api" and "ftp://ap".
 * https://regex101.com/?flavor=javascript&regex=%5Ehttps%3F%3A%5C%2F%5C%2F%5B%5E%5Cs%2F%5D%2B%24&testString=http%3A%2F%2Factivepieces%3A80%0Ahttp%3A%2F%2Fap%2Fapi
 */
const BASE_URL = /^https?:\/\/[^\s/]+$/;

/** The server's Activepieces settings, or null when automations are off (ACTIVEPIECES_URL is empty). */
export function apSettings(env: Record<string, string | undefined>): { url: string; admin: { email: string; password: string } | null } | null {
  const url = env.ACTIVEPIECES_URL?.trim().replace(TRAILING_SLASHES, "") ?? "";
  if (!BASE_URL.test(url)) return null;
  const email = env.ACTIVEPIECES_ADMIN_EMAIL?.trim() ?? "";
  const password = env.ACTIVEPIECES_ADMIN_PASSWORD?.trim() ?? "";
  return { url, admin: email && password.length >= MIN_PASSWORD ? { email, password } : null };
}

type J = Record<string, unknown>;
export const obj = (v: unknown): J => (v && typeof v === "object" && !Array.isArray(v) ? (v as J) : {});
export const str = (v: unknown): string => (typeof v === "string" ? v : "");
export const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
