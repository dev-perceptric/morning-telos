import * as Sentry from "@sentry/nextjs";
import { hostEnv, hostOf, isSiteHost } from "@/lib/sites/host";
import { serveSite, type ServeRequest } from "@/lib/sites/serve";
import { clientIp, isBot, serveDeps, whoOf } from "@/lib/sites/serveServer";

// A customer's live site. src/proxy.ts sends every request for a site host here, with the path the visitor asked for
// after /sites-render. The app's own hosts get a plain 404, so nobody can show a site under the app's address.
export const dynamic = "force-dynamic";

const FORM_MAX = 16_384;
const NOT_FOUND = 404;
const TOO_BIG = 413;
const BROKEN = 500;

type Ctx = { params: Promise<{ path?: string[] }> };

const plain = (status: number, text: string) => new Response(text, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

async function formOf(request: Request): Promise<Record<string, string> | null> {
  if (Number(request.headers.get("content-length") ?? 0) > FORM_MAX) return null;
  const text = await request.text();
  if (text.length > FORM_MAX) return null;
  return Object.fromEntries(new URLSearchParams(text));
}

async function handle(request: Request, ctx: Ctx): Promise<Response> {
  const header = request.headers.get("host");
  if (!isSiteHost(header, hostEnv(process.env))) return plain(NOT_FOUND, "Not found");
  const { path } = await ctx.params;
  const req: ServeRequest = { method: request.method, host: hostOf(header), path: `/${(path ?? []).join("/")}`, who: whoOf(clientIp(request.headers)), bot: isBot(request.headers.get("user-agent")) };
  if (request.method === "POST") {
    const form = await formOf(request);
    if (!form) return plain(TOO_BIG, "That message is too long.");
    req.form = form;
  }
  try {
    const res = await serveSite(req, serveDeps((m) => console.error(m)));
    return new Response(request.method === "HEAD" ? null : res.body, { status: res.status, headers: res.headers });
  } catch (e) {
    Sentry.captureException(e);
    return plain(BROKEN, "This site isn't working right now. Try again in a minute.");
  }
}

export const GET = handle;
export const HEAD = handle;
export const POST = handle;
