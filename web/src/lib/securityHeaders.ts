// The headers every app response gets (src/proxy.ts). No other site can show the app in a frame, so nobody can trick
// a click on Approve or Delete. Customer sites get their own, stricter set (src/lib/sites/serve.ts), so these are not
// in next.config.ts, where they would replace the site's.
export const APP_HEADERS: Readonly<Record<string, string>> = {
  "X-Frame-Options": "DENY",
  "Content-Security-Policy": "frame-ancestors 'none'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "same-origin",
};
