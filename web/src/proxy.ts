// Every request gets the app's security headers (src/lib/securityHeaders.ts).
import { NextResponse } from "next/server";
import { APP_HEADERS } from "./lib/securityHeaders.ts";

// Next copies a request's body for the proxy and keeps only the first 10 MB, so long call recordings skip it. That route
// sets the same headers itself (src/app/api/meetings/audio/route.ts).
export const config = { matcher: ["/((?!api/meetings/audio$).*)"] };

export function proxy() {
  const res = NextResponse.next();
  Object.entries(APP_HEADERS).forEach(([k, v]) => res.headers.set(k, v));
  return res;
}
