// Keeps sites we host from being used to trick people. Our forms only ever ask for a name, email, phone, message and a
// time (render.ts draws them, and tests/siteSafety.test.ts checks no page can get a password or card field). This file
// stops the words of a page from asking for those things instead, like "Enter your card number below". Publishing is
// blocked while any page does (publish.ts). Pure.
import type { Page, SiteDoc } from "./schema.ts";
import type { StoredSite } from "./siteTools.ts";

// Words that ask a visitor for a secret: passwords, card numbers, bank logins, social security numbers, crypto wallet
// phrases. Matches "your password", "card number", "CVV", "routing number", "seed phrase"; rejects "passport photos".
// https://regex101.com/?flavor=javascript&flags=i&regex=%5Cb(pass%20%3Fwords%3F%7Cpasscodes%3F%7Cpin%20(?%3Acode%7Cnumber)%7Ccard%20numbers%3F%7Ccredit%20card%20details%7Ccvv%7Ccvc%7Csecurity%20code%7Cexpiry%20date%7Cexpiration%20date%7Crouting%20numbers%3F%7Cbank%20(?%3Alogin%7Caccount%20number)%7Csocial%20security%20numbers%3F%7Cssn%7Cseed%20phrase%7Crecovery%20phrase%7Cprivate%20key%7Cone-time%20code%7Cverification%20code)%5Cb&testString=Enter%20your%20card%20number%20and%20CVV
const SECRET_RE = /\b(pass ?words?|passcodes?|pin (?:code|number)|card numbers?|credit card details|cvv|cvc|security code|expiry date|expiration date|routing numbers?|bank (?:login|account number)|social security numbers?|ssn|seed phrase|recovery phrase|private key|one-time code|verification code)\b/i;

/** Every bit of text in a value, with where it sits, like "services.items[2].text". */
function texts(v: unknown, where: string, out: { where: string; text: string }[]): void {
  if (typeof v === "string") {
    out.push({ where, text: v });
    return;
  }
  if (Array.isArray(v)) {
    v.forEach((x, i) => texts(x, `${where}[${i}]`, out));
    return;
  }
  if (v && typeof v === "object") Object.entries(v).forEach(([k, x]) => texts(x, where ? `${where}.${k}` : k, out));
}

/** The first secret one part of the site asks for, or null. */
function firstAsk(label: string, value: unknown): string | null {
  const found: { where: string; text: string }[] = [];
  texts(value, "", found);
  const hit = found.map((t) => ({ ...t, m: SECRET_RE.exec(t.text) })).find((t) => t.m);
  return hit?.m ? `${label} (${hit.where}) mentions "${hit.m[0]}"` : null;
}

/**
 * Why the site can't be published because it asks visitors for a secret, or null when it's fine. Our forms never ask
 * for these, so a page that mentions them is either a mistake or a scam.
 */
export function secretAsk(doc: StoredSite): string | null {
  const parts: [string, unknown][] = [
    ["The header", doc.site.header satisfies SiteDoc["header"]],
    ["The footer", doc.site.footer satisfies SiteDoc["footer"]],
    ...doc.pages.map((p: Page): [string, unknown] => [`The page ${p.path}`, { title: p.title, description: p.description, sections: p.sections }]),
  ];
  const hit = parts.map(([label, v]) => firstAsk(label, v)).find(Boolean);
  return hit ? `${hit}. Sites we host never ask visitors for passwords, card numbers, bank details or codes. Take those words out, then publish again.` : null;
}
