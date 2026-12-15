// "Report this site" on every live site (serve.ts): the reasons a visitor can pick, saved as their keys in site_reports
// (041_site_growth.sql) and shown in the Staff console. Shared by the server and the browser. Pure.

export const REPORT_REASONS = {
  scam: "It's a scam, or it pretends to be another business",
  sensitive: "It asks for passwords, card numbers or bank details",
  spam: "It's spam",
  copy: "It copies my business or my work",
  other: "Something else",
} as const;
export type ReportReason = keyof typeof REPORT_REASONS;
export type SiteReport = { reason: ReportReason; details: string; email: string };

export const isReason = (v: unknown): v is ReportReason => typeof v === "string" && Object.hasOwn(REPORT_REASONS, v);
