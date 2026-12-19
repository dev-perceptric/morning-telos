// Every request gets the app's security headers (src/lib/securityHeaders.ts).
import { NextResponse } from "next/server";
import { APP_HEADERS } from "./lib/securityHeaders.ts";

export function proxy() {
  const res = NextResponse.next();
  Object.entries(APP_HEADERS).forEach(([k, v]) => res.headers.set(k, v));
  return res;
}
