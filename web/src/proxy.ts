// Sends every request for a customer's live site to src/app/sites-render, which shows the site with its own headers.
// Every other request is the app's and gets the app's security headers. Which hosts are sites: src/lib/sites/host.ts.
import { NextResponse, type NextRequest } from "next/server";
import { APP_HEADERS } from "./lib/securityHeaders.ts";
import { hostEnv, isSiteHost } from "./lib/sites/host.ts";

const SITES_RENDER = "/sites-render";

export function proxy(request: NextRequest) {
  if (isSiteHost(request.headers.get("host"), hostEnv(process.env))) {
    const url = request.nextUrl.clone();
    url.pathname = `${SITES_RENDER}${url.pathname}`;
    return NextResponse.rewrite(url);
  }
  const res = NextResponse.next();
  Object.entries(APP_HEADERS).forEach(([k, v]) => res.headers.set(k, v));
  return res;
}
