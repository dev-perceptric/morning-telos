// Account emails Morning Telos sends, as pure builders: data in, subject, preview line, HTML and plain text out.
// Copied from Arrowsterr's src/lib/emails.ts (authEmail, securityNoticeEmail). Look and parts: ./emailKit.ts.

import { renderEmail, type Block, type Email, type EmailParts } from "./emailKit.ts";
import { PAID_PLANS, PLANS } from "./plans.ts";
import type { AgentKey } from "./team.ts";
import { appLink, facesBlock, fromBlock, personBlock, TEAM_ORDER } from "./teamEmails.ts";
import { KEPT_LINE, removalLine, type Removal } from "./removal.ts";

type Footer = EmailParts["footer"];

export type AuthKind = "confirm" | "magic" | "recovery" | "invite" | "email_change_old" | "email_change_new" | "reauth";

export type AuthData = {
  /** The link that finishes the step (Supabase's verify link). */
  url: string;
  /** The address this email goes to. */
  email: string;
  /** The 6-digit code, when Supabase sends one. */
  code?: string;
  /** For an email change: the new address. */
  newEmail?: string;
  /** For an email change: the current address. */
  oldEmail?: string;
  /** The person's name from sign-up, if known. */
  name?: string;
  /** For an invite: who sent it and to which workspace, if known. */
  inviter?: string;
  workspace?: string;
};

const firstName = (name?: string) => name?.trim().split(/\s+/)[0]?.slice(0, 40) || "";
const clip = (s: string | undefined, n = 80) => s?.replace(/\s+/g, " ").trim().slice(0, n) || "";

/**
 * Sign-in emails. The Send Email hook (src/app/api/auth/email-hook) picks one per email_action_type and sends it
 * through Resend.
 */
export function authEmail(kind: AuthKind, a: AuthData): Email {
  const footer: Footer = { text: `Sent by Morning Telos to ${a.email}. This is an account email, so you can't turn it off.` };
  const ignore = (what: string): Block => ({ t: "small", text: `If you didn't ${what}, you can ignore this email. Your account stays as it is.` });
  const code = a.code ? [{ t: "code" as const, label: "Or enter this code", code: a.code }] : [];
  const first = firstName(a.name);
  switch (kind) {
    case "confirm":
      return renderEmail({
        subject: "Confirm your email for Morning Telos",
        preview: a.code ? `Your code is ${a.code}. It works for 1 hour.` : "One click to finish setting up your AI team.",
        title: first ? `Welcome, ${first}` : "Welcome to Morning Telos",
        blocks: [{ t: "p", text: `Confirm ${a.email} to finish setting up your account. Then your AI team can get to work.` }],
        button: { label: "Confirm my email", url: a.url },
        after: [...code, { t: "small", text: "The link and the code work for 1 hour and only once." }, ignore("sign up")],
        footer,
      });
    case "magic":
      return renderEmail({
        subject: a.code ? `${a.code} is your Morning Telos login code` : "Log in to Morning Telos",
        preview: a.code ? `Your code is ${a.code}. It works for 1 hour.` : "One click to log in.",
        title: "Log in to Morning Telos",
        blocks: [{ t: "p", text: `Use the button or the code to log in as ${a.email}. Both work for 1 hour and only once.` }],
        button: { label: "Log in", url: a.url },
        after: [...code, ignore("ask to log in")],
        footer,
      });
    case "recovery":
      return renderEmail({
        subject: "Reset your Morning Telos password",
        preview: `Choose a new password for ${a.email}. The link works for 1 hour.`,
        title: "Reset your password",
        blocks: [{ t: "p", text: `We got a request to reset the password for ${a.email}. The link works for 1 hour and only once.` }],
        button: { label: "Choose a new password", url: a.url },
        after: [...code, { t: "small", text: "If you didn't ask for this, your password stays the same. Someone may have typed your email by mistake." }],
        footer,
      });
    case "invite": {
      const who = clip(a.inviter);
      const where = clip(a.workspace);
      const team = where ? `the ${where} team` : "a team";
      return renderEmail({
        subject: who ? `${who} invited you to Morning Telos` : "You're invited to Morning Telos",
        preview: "Join your team and meet your AI employees.",
        title: "You're invited",
        blocks: [
          { t: "p", text: who ? `${who} invited ${a.email} to join ${team} on Morning Telos.` : `${a.email} was invited to join ${team} on Morning Telos.` },
          { t: "p", text: "Morning Telos gives your business an AI team. You chat with them, tag them with @, and approve their work." },
        ],
        button: { label: "Accept the invite", url: a.url },
        after: [ignore("expect this invite")],
        footer,
      });
    }
    case "email_change_old": {
      const next = a.newEmail ?? "a new address";
      return renderEmail({
        subject: "Confirm your Morning Telos email change",
        preview: `Your email is changing to ${next}.`,
        title: "Confirm your email change",
        blocks: [{ t: "p", text: `Someone asked to change this account's email from ${a.email} to ${next}. Confirm it here to go ahead.` }],
        button: { label: "Confirm the change", url: a.url },
        after: [...code, { t: "small", text: "If you didn't ask for this, don't click the button. Change your password in Settings." }],
        footer,
      });
    }
    case "email_change_new":
      return renderEmail({
        subject: "Confirm your new Morning Telos email",
        preview: "One click to start using this address on Morning Telos.",
        title: "Confirm your new email",
        blocks: [{ t: "p", text: `Confirm ${a.email} as the new email for your Morning Telos account${a.oldEmail ? `. It replaces ${a.oldEmail}` : ""}.` }],
        button: { label: "Confirm new email", url: a.url },
        after: [...code, ignore("ask for this")],
        footer,
      });
    case "reauth":
      return renderEmail({
        subject: `${a.code ?? "Your"} is your Morning Telos security code`,
        preview: "Enter it to finish the change you started.",
        title: "Your security code",
        blocks: [{ t: "p", text: "Enter this code in Morning Telos to finish the change you started, like a new password." }],
        after: [...(a.code ? [{ t: "code" as const, label: "Security code", code: a.code }] : []), ignore("start a change")],
        footer,
      });
  }
}

/** Security notices Supabase can send after a change: a new password, email, sign-in method or 2-step code. */
export function securityNoticeEmail(kind: string, a: { email: string; detail?: string; settingsUrl: string; resetUrl: string }): Email | null {
  const detail = clip(a.detail);
  // Supabase names sign-in providers in lowercase, like "google".
  const method = detail ? detail.charAt(0).toUpperCase() + detail.slice(1) : "";
  const notes: Record<string, [string, string]> = {
    password_changed_notification: ["Your password was changed", "The password for your Morning Telos account was just changed."],
    email_changed_notification: ["Your email was changed", `Your Morning Telos account's email was changed${detail ? ` to ${detail}` : ""}.`],
    identity_linked_notification: ["A login method was added", `${method ? `You can now log in to your Morning Telos account with ${method}` : "A new login method was added to your Morning Telos account"}.`],
    identity_unlinked_notification: ["A login method was removed", `${method ? `You can no longer log in to your Morning Telos account with ${method}` : "A login method was removed from your Morning Telos account"}.`],
    mfa_factor_enrolled_notification: ["2-step login was turned on", "A new 2-step login method was added to your Morning Telos account."],
    mfa_factor_unenrolled_notification: ["2-step login was removed", "A 2-step login method was removed from your Morning Telos account."],
    phone_changed_notification: ["Your phone number was changed", "The phone number on your Morning Telos account was changed."],
  };
  const n = notes[kind];
  if (!n) return null;
  return renderEmail({
    subject: n[0],
    preview: "If this was you, there's nothing to do.",
    title: n[0],
    blocks: [
      { t: "p", text: n[1] },
      { t: "p", text: "If this was you, there's nothing to do. If it wasn't, reset your password now and check your settings." },
    ],
    button: { label: "Reset my password", url: a.resetUrl },
    link: { label: "Open settings", url: a.settingsUrl },
    paste: false,
    footer: { text: `Sent by Morning Telos to ${a.email} to keep your account safe.` },
  });
}

// ─────────────── trial and lifecycle emails ───────────────
// Sent to the workspace's owner by the hourly lifecycle_emails job (src/lib/lifecycleSend.ts). Which one is due
// when: src/lib/lifecycle.ts. Copied from Arrowsterr's trialEmail and tasksEmail.

/** What the team did in a stretch of time, read from chats, approvals and routine runs. byAgent: each teammate's
 * replies and finished approvals, for the digest's one line per teammate. */
export type TeamStats = { chats: number; approvals: number; routines: number; byAgent?: Partial<Record<AgentKey, AgentStats>> };
export type AgentStats = { replies: number; approvals: number };

export type OwnerMail = {
  /** The owner's address. */
  email: string;
  /** The workspace's name. */
  workspace: string;
  /** The app's address, like https://chat.morningtelos.com. */
  appUrl: string;
  /** The workspace's time zone, for dates. */
  timezone: string;
};

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const statLines = (s: TeamStats) => [count(s.chats, "chat"), count(s.approvals, "approval done", "approvals done"), count(s.routines, "scheduled job run", "scheduled jobs run")];
const dayOf = (at: Date, timezone: string) => at.toLocaleDateString("en-US", { timeZone: timezone, weekday: "long", month: "long", day: "numeric" });
const timeOf = (at: Date, timezone: string) => at.toLocaleTimeString("en-US", { timeZone: timezone, hour: "numeric", minute: "2-digit" });
const shortDay = (at: Date, timezone: string) => at.toLocaleDateString("en-US", { timeZone: timezone, month: "short", day: "numeric" });
const billingUrl = (o: OwnerMail, campaign: string) => appLink(o, "/billing", campaign);
const ownerFooter = (o: OwnerMail): Footer => ({ text: `Sent to ${o.email} because you own ${clip(o.workspace)} on Morning Telos. Trial and billing emails always go to the owner.` });

/** What a teammate the owner hasn't used yet could do, for day 7. */
const UNUSED_LINES: Partial<Record<AgentKey, string>> = {
  support: "can answer your inbox, so customers hear back fast.",
  forms: "can book meetings and send reminders, so fewer people miss them.",
  seo: "can find what people search for, so more of them find your site.",
  web: "can connect your email and calendar, so the team works where you already do.",
  social: "can plan and write your posts for the week.",
  sales: "can find new leads and follow up on quotes.",
  email: "can write a welcome series in your voice.",
};

/** Day 7 of the trial: what the team did so far, and the teammates the owner hasn't met yet. */
export function trialDay7Email(o: OwnerMail, stats: TeamStats, used: AgentKey[] = []): Email {
  const quiet = !stats.chats && !stats.approvals && !stats.routines;
  const unused = (Object.keys(UNUSED_LINES) as AgentKey[]).filter((k) => !used.includes(k)).slice(0, 4);
  const intro: Block[] = quiet
    ? [
        { t: "p", text: "Hi, it's Alexander. Can you believe it's been a week already?" },
        { t: "p", text: "The team is still waiting for its first job. A small one today is a great way to start." },
      ]
    : [{ t: "p", text: `Hi, it's Alexander. One week in already! Here's what the team did for ${clip(o.workspace, 50)}:` }];
  const next: Block[] = unused.length
    ? [{ t: "p", text: quiet ? "Here's where we could help first:" : "A few of us haven't had a job yet. Here's where we could help next:" }, ...unused.map((k) => personBlock(o, k, UNUSED_LINES[k]!))]
    : [
        { t: "p", text: "You've already worked with most of us. Wonderful!" },
        { t: "p", text: "Putting a job on a schedule is a good next step, so the work you repeat happens on its own." },
      ];
  return renderEmail({
    subject: "Your first week with your AI team",
    preview: quiet ? "Your team is ready for its first job." : `${statLines(stats).join(", ")} so far.`,
    title: "One week in",
    blocks: [
      fromBlock(o, "chief"),
      ...intro,
      ...(quiet ? [] : [{ t: "list" as const, items: statLines(stats) }]),
      ...next,
      { t: "p", text: "To give someone a job, tag a teammate with @ in a chat." },
    ],
    button: { label: "Open your team", url: appLink(o, "/", "trial_day7") },
    footer: ownerFooter(o),
  });
}

const PLAN_LINES = PAID_PLANS.map((p) => `${PLANS[p].name}: $${PLANS[p].price} a month`);

/** 2 days before the trial's last day: pick a plan. */
export function trialDay12Email(o: OwnerMail, ends: Date, plans: string[] = PLAN_LINES): Email {
  return renderEmail({
    subject: "Your free trial ends in 2 days",
    preview: "Pick a plan to keep your team working.",
    title: "2 days left in your trial",
    blocks: [
      facesBlock(o),
      { t: "p", text: `Your free trial for ${clip(o.workspace, 50)} ends on ${dayOf(ends, o.timezone)} at ${timeOf(ends, o.timezone)}.` },
      { t: "p", text: "Pick a plan before then, and the team keeps going without a break." },
      { t: "p", text: "Your chats, knowledge and jobs all stay right where they are." },
      { t: "list", items: plans },
    ],
    button: { label: "Pick a plan", url: billingUrl(o, "trial_day12") },
    footer: ownerFooter(o),
  });
}

/** The trial's last day. When the trial ends early in the morning, this goes the day before and says tomorrow. */
export function trialLastDayEmail(o: OwnerMail, ends: Date, now: Date): Email {
  const today = shortDay(ends, o.timezone) === shortDay(now, o.timezone);
  const when = today ? "today" : "tomorrow";
  return renderEmail({
    subject: `Your free trial ends ${when}`,
    preview: "Pick a plan so your team keeps working.",
    title: "Last day of your trial",
    blocks: [
      facesBlock(o),
      { t: "p", text: `Your free trial for ${clip(o.workspace, 50)} ends ${when} at ${timeOf(ends, o.timezone)}.` },
      { t: "p", text: "After that, the team takes a break until you pick a plan." },
      { t: "p", text: "It only takes a minute, and everything you've set up stays put." },
    ],
    button: { label: "Pick a plan", url: billingUrl(o, "trial_last_day") },
    footer: ownerFooter(o),
  });
}

/** The morning after a trial ended with no plan. `removal` is what will be deleted and when, if anything. */
export function trialEndedEmail(o: OwnerMail, removal: Removal | null = null): Email {
  return renderEmail({
    subject: "Your AI team is paused",
    preview: "Pick a plan to wake them up.",
    title: "Your team is paused",
    blocks: [
      facesBlock(o, true),
      { t: "p", text: `Your free trial for ${clip(o.workspace, 50)} has ended, so the team is taking a little nap.` },
      { t: "p", text: KEPT_LINE },
      ...(removal
        ? [
            { t: "p" as const, text: removalLine(removal, o.timezone) },
            { t: "p" as const, text: "Pick a plan before then, and we'll keep all of it." },
          ]
        : [{ t: "p" as const, text: "Pick a plan whenever you're ready, and the team gets back to work." }]),
      { t: "p", text: "We've signed out of any apps you connected, like Gmail, so you'd connect those again." },
    ],
    button: { label: "Pick a plan", url: billingUrl(o, "trial_ended") },
    footer: ownerFooter(o),
  });
}

/** 80% of this period's AI allowance is used. */
export function aiAllowanceEmail(o: OwnerMail, u: { percent: number; trial: boolean; top: boolean }): Email {
  const pct = Math.max(0, Math.min(100, Math.round(u.percent)));
  const what = u.trial ? "the AI credits for your free trial" : "this month's AI credits";
  const next = u.trial ? ["When they run out, the team pauses until you pick a plan."] : [
    "When they run out, the team pauses until they reset next month.",
    "You can buy more credits at any time. Those never expire.",
    ...(u.top ? [] : ["Upgrade your plan for more credits each month."]),
  ];
  return renderEmail({
    subject: `Your team used ${pct}% of its AI credits`,
    preview: next[0],
    title: "Your AI credits are running low",
    blocks: [
      fromBlock(o, "chief"),
      { t: "p", text: "Hi, it's Alexander, with a quick heads-up." },
      { t: "p", text: `Your team at ${clip(o.workspace, 50)} has used ${pct}% of ${what}.` },
      ...next.map((text): Block => ({ t: "p", text })),
    ],
    button: { label: u.trial ? "Pick a plan" : "Buy more credits", url: billingUrl(o, "ai_80") },
    footer: ownerFooter(o),
  });
}

/** One teammate's line in the digest, like "sent 12 replies and finished 2 approved jobs." */
export function agentLine(a: AgentStats): string {
  const parts = [a.replies ? `sent ${count(a.replies, "reply", "replies")}` : "", a.approvals ? `finished ${count(a.approvals, "approved job")}` : ""].filter(Boolean);
  return `${parts.join(" and ")}.`;
}

/** Monday morning: what the team did last week. People can turn it off, so it carries an unsubscribe link. */
export function weeklyDigestEmail(o: OwnerMail, stats: TeamStats, week: { from: Date; to: Date }, unsubscribeUrl: string): Email {
  const quiet = !stats.chats && !stats.approvals && !stats.routines;
  // The week runs to midnight on Monday, so its last day is the Sunday before.
  const last = new Date(week.to.getTime() - 1);
  const busy = TEAM_ORDER.filter((k) => {
    const a = stats.byAgent?.[k];
    return Boolean(a && (a.replies || a.approvals));
  });
  return renderEmail({
    subject: `Your team's week at ${clip(o.workspace, 60)}`,
    preview: quiet ? "A quiet week. Give your team a job." : `${statLines(stats).join(", ")}.`,
    title: "Your team's week",
    blocks: [
      fromBlock(o, "chief"),
      { t: "p", text: `Good morning! Here's the team's week, from ${shortDay(week.from, o.timezone)} to ${shortDay(last, o.timezone)}.` },
      { t: "list", items: statLines(stats) },
      ...busy.map((k) => personBlock(o, k, agentLine(stats.byAgent![k]!))),
      ...(quiet ? [{ t: "p" as const, text: "A quiet one! We're ready whenever you are. Tag a teammate with @ to give us a job." }] : []),
    ],
    button: { label: "Open your team", url: appLink(o, "/", "weekly_digest") },
    footer: {
      text: `Sent to ${o.email} because you own ${clip(o.workspace)} on Morning Telos. You can turn off the weekly digest and tips in Settings.`,
      links: [{ label: "Unsubscribe", url: unsubscribeUrl }],
    },
  });
}
