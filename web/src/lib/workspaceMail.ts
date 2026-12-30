// The invite and goodbye emails. Plain on purpose: the auth emails work (P1.4) gives every email the Morning Telos
// look later.
import { sendBuilt, type MailDeps } from "./email.ts";
import { roleLabel, type Role } from "./workspace.ts";

export type Mail = { subject: string; html: string; text: string };

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function page(lines: string[], button?: { label: string; href: string }): string {
  const body = lines.map((l) => `<p style="margin:0 0 16px">${esc(l)}</p>`).join("");
  const cta = button
    ? `<p style="margin:24px 0"><a href="${esc(button.href)}" style="background:#141413;color:#fff;padding:12px 20px;border-radius:10px;text-decoration:none;font-weight:600">${esc(button.label)}</a></p>`
    : "";
  return `<div style="font-family:system-ui,-apple-system,sans-serif;font-size:16px;line-height:1.5;color:#141413;max-width:520px">${body}${cta}<p style="margin:24px 0 0;color:#8c8b84;font-size:13px">Morning Telos</p></div>`;
}

export function inviteMail(p: { workspace: string; inviter: string | null; role: Role; link: string }): Mail {
  const who = p.inviter ? `${p.inviter} invited you` : "You were invited";
  const lines = [
    `${who} to join ${p.workspace} on Morning Telos as ${/^[AEIOU]/.test(roleLabel(p.role)) ? "an" : "a"} ${roleLabel(p.role).toLowerCase()}.`,
    "Morning Telos gives a small business an AI assistant that does real work. Open the link to join. Use this email address to sign up or log in.",
    "The link works for 7 days.",
  ];
  return {
    subject: `Join ${p.workspace} on Morning Telos`,
    html: page(lines, { label: "Join the workspace", href: p.link }),
    text: `${lines.join("\n\n")}\n\n${p.link}\n`,
  };
}

export function goodbyeMail(p: { workspace: string }): Mail {
  const lines = [
    `Your workspace ${p.workspace} is deleted. We removed its members, invites and everything Telos made.`,
    "Thank you for trying Morning Telos. If you want to come back, you can start again any time.",
    "If you did not ask for this, reply to this email right away.",
  ];
  return { subject: `${p.workspace} was deleted`, html: page(lines), text: `${lines.join("\n\n")}\n` };
}

/** Send one email. Returns false when email isn't set up, and throws when it can't be sent. */
export const sendMail = (d: MailDeps, to: string, mail: Mail): Promise<boolean> => sendBuilt(to ? [to] : [], mail, d, { group: "workspace" });
