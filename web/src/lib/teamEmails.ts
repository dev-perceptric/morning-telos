// The emails that teach an owner what their team can do. Each one comes from one teammate, with their picture, and
// shows one thing to try, with one button. Which one is due when: src/lib/lifecycle.ts. Sent by the hourly
// lifecycle_emails job (src/lib/lifecycleSend.ts).
//
// Pictures: public/img/email/<key>.png, round PNGs made from site/img/team/<name>-face.webp, served from the app's
// own address. PNG because Outlook shows no WebP, and a full https address because email has no relative paths.
//
// Links carry utm tags so PostHog can tell which email brought someone back. A link with ask= opens Home with that
// message typed in the box (src/lib/emailLinks.ts). It's never sent until the person sends it.

import { renderEmail, type Block, type Email, type Face, type Link } from "./emailKit.ts";
import { KEPT_LINE, removalLine, type Removal } from "./removal.ts";
import { AGENTS, type AgentKey } from "./team.ts";

/** What one email needs about its owner. The same shape as OwnerMail in emails.ts. */
export type TeamMail = { email: string; workspace: string; appUrl: string; timezone: string };

export const TEAM_ORDER: AgentKey[] = ["chief", "sales", "support", "forms", "email", "social", "seo", "web"];

const clip = (s: string, max = 80) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}...` : s);

/** A teammate's round email picture. Paused ones are gray. */
export const faceUrl = (appUrl: string, k: AgentKey, paused = false) => `${appUrl}/img/email/${k}${paused ? "-paused" : ""}.png`;

export const face = (o: { appUrl: string }, k: AgentKey, paused = false): Face => ({ name: AGENTS[k].god, img: faceUrl(o.appUrl, k, paused) });

/** The row at the top: who the email is from. */
export const fromBlock = (o: { appUrl: string }, k: AgentKey): Block => ({ t: "from", name: AGENTS[k].god, role: `${AGENTS[k].name} on your team`, img: faceUrl(o.appUrl, k) });

/** Every teammate's face in one row. */
export const facesBlock = (o: { appUrl: string }, paused = false): Block => ({ t: "faces", people: TEAM_ORDER.map((k) => face(o, k, paused)) });

/** One teammate's card, with their picture and a line about them. */
export const personBlock = (o: { appUrl: string }, k: AgentKey, text: string, link?: Link): Block => ({ t: "person", name: AGENTS[k].god, img: faceUrl(o.appUrl, k), text, ...(link ? { link } : {}) });

/** A link into the app, tagged with the email it came from. ask: a message to type in for the person. */
export function appLink(o: { appUrl: string }, path: string, campaign: string, ask?: string): string {
  const q = new URLSearchParams({ utm_source: "email", utm_medium: "lifecycle", utm_campaign: campaign });
  if (ask) q.set("ask", ask);
  return `${o.appUrl}${path}?${q.toString()}`;
}

const tipsFooter = (o: TeamMail, unsubscribeUrl: string) => ({
  text: `Sent to ${o.email} because you own ${clip(o.workspace)} on Morning Telos. You can turn off tips and the weekly digest in Settings, under Notifications.`,
  links: [{ label: "Unsubscribe", url: unsubscribeUrl }],
});
const ownerFooter = (o: TeamMail) => ({ text: `Sent to ${o.email} because you own ${clip(o.workspace)} on Morning Telos.` });

// ─────────────── the topics ───────────────

/** What a workspace has already done, so a tip about it can be skipped. Read by lifecycleDb.ts. */
export type Usage = {
  /** Chats started, ever. */
  chats: number;
  /** Teammates that have done any work: a reply, an approval or a routine. */
  agents: AgentKey[];
  /** Apps connected and working. */
  apps: number;
  /** Knowledge docs. */
  knowledge: number;
  /** Routines set up. */
  routines: number;
  /** Approvals the owner said yes or no to, ever. */
  approvalsDone: number;
  /** The oldest approval still waiting, and how many wait. Null when none waits. */
  waiting: { id: number; at: string; agent: AgentKey; count: number } | null;
  /** Someone in the workspace texts or uses Telegram with the team. */
  texting: boolean;
  /** A social account is connected. */
  social: boolean;
  /** Emails already sent to this workspace lately, newest first. */
  sent: { kind: string; at: string }[];
};

export type Topic = {
  id: string;
  agent: AgentKey;
  subject: string;
  preview: string;
  title: string;
  /** The teammate's own words, one paragraph each. */
  body: string[];
  button: { label: string; path: string; ask?: string };
  /** True when the workspace already does this, so the tip would teach nothing new. */
  done?: (u: Usage) => boolean;
};

const used = (k: AgentKey) => (u: Usage) => u.agents.includes(k);

/** Every tip, in the order the trial sends them. Weekly tips for paying customers pick from all of them. */
export const TOPICS: Topic[] = [
  {
    id: "knowledge",
    agent: "chief",
    subject: "Teach us your business in 5 minutes",
    preview: "If a customer asked us your prices, would we know?",
    title: "Tell us about your business",
    body: [
      "Hi again, it's Alexander. Quick question for you.",
      "If a customer asked us your prices right now, would we know the answer?",
      "Let's make sure we do. Add your services, prices and hours to Knowledge.",
      "Every teammate reads it before they answer, so replies sound like you and the facts are right.",
      "A short list is plenty to start. You can paste a page from your website if that's easier.",
    ],
    button: { label: "Add your business info", path: "/knowledge" },
    done: (u) => u.knowledge > 0,
  },
  {
    id: "apps",
    agent: "web",
    subject: "Let's connect your email and calendar",
    preview: "Right now, Irene can't see your inbox.",
    title: "Connect your apps",
    body: [
      "Hi, I'm Archon. I'm the one who plugs the team into your tools.",
      "Here's the thing: right now, Irene can't see your inbox and Cleo can't see your calendar.",
      "Connect Gmail or Outlook, and Google Calendar or Calendly. Each one takes about a minute.",
      "You sign in with the app itself, so we never see your password.",
      "That's when the team starts saving you real hours.",
    ],
    button: { label: "Connect an app", path: "/integrations" },
    done: (u) => u.apps > 0,
  },
  {
    id: "support",
    agent: "support",
    subject: "I can take your inbox off your plate",
    preview: "It's 9 PM and 40 emails are still waiting...",
    title: "Let me handle your inbox",
    body: [
      "Hi, I'm Irene. Can I paint you a picture?",
      "It's 9 PM. You're finally on the couch, and 40 emails are still waiting for you.",
      "Now picture this instead: you open your inbox and the replies are already written, in your voice.",
      "You read each one and tap approve. Nothing goes out without your OK.",
      "Want to try it on today's inbox? It takes about a minute.",
    ],
    button: { label: "Ask Irene to check my inbox", path: "/", ask: "@Irene Please look at my inbox and tell me what needs a reply today." },
    done: used("support"),
  },
  {
    id: "social",
    agent: "social",
    subject: "Your week of posts, ready by Monday",
    preview: "Be honest: when did you last post?",
    title: "Let me plan your posts",
    body: [
      "Hey, Leo here. Be honest: when did you last post?",
      "If it's been a while, you're in good company. Posting is the first thing to slip when work gets busy.",
      "So let me take it. Tell me what's going on this week, and I'll plan and write the posts.",
      "You'll see every post before it goes live, and you can change any of them.",
      "Start small. Ask me for next week's plan and see what you think.",
    ],
    button: { label: "Ask Leo for a week of posts", path: "/", ask: "@Leo Plan my social posts for next week." },
    done: (u) => u.agents.includes("social") || u.social,
  },
  {
    id: "forms",
    agent: "forms",
    subject: "Fewer no-shows, less back and forth",
    preview: "You know that feeling when a booking doesn't show?",
    title: "Let me handle your bookings",
    body: [
      "Hi, I'm Cleo. You know that feeling when your 2 o'clock just doesn't show up?",
      "Most of the time, life got busy and they forgot.",
      "A friendly reminder the day before fixes a lot of that, and I can send those for you.",
      "I can also find open times, book meetings and turn your call notes into to-dos.",
      "Tell me how far ahead you'd like reminders sent, and I'll set it up.",
    ],
    button: { label: "Ask Cleo to set up reminders", path: "/", ask: "@Cleo Help me set up reminder emails so fewer people miss their appointments." },
    done: used("forms"),
  },
  {
    id: "sales",
    agent: "sales",
    subject: "Let's find you some new customers",
    preview: "Think about your favorite customer for a second.",
    title: "Let me find you leads",
    body: [
      "Hi, I'm Midas, the sales rep on your team.",
      "Think about your favorite customer for a second. Wouldn't ten more like them be nice?",
      "Tell me who they are, and I'll go find people who look a lot like them.",
      "For each lead, you'll get why they might need you and a short email to say hello.",
      "Nothing is sent until you approve it.",
    ],
    button: { label: "Ask Midas for 10 leads", path: "/", ask: "@Midas Find 10 new leads for my business." },
    done: used("sales"),
  },
  {
    id: "email",
    agent: "email",
    subject: "Emails that bring customers back",
    preview: "Your past customers already like you.",
    title: "Let me write your email campaigns",
    body: [
      "Hi, I'm Cyrus. Here's something worth remembering: your past customers already like you.",
      "Sometimes they just need a friendly reminder that you're still here.",
      "I write those emails in your voice, from a welcome series to a hello for old friends.",
      "They go out from your own inbox a few at a time, so they feel personal.",
      "A welcome series for new customers is usually the best place to start.",
    ],
    button: { label: "Ask Cyrus for a welcome series", path: "/", ask: "@Cyrus Write a welcome email series for new customers." },
    done: used("email"),
  },
  {
    id: "seo",
    agent: "seo",
    subject: "Do people find you on Google and ChatGPT?",
    preview: "When someone nearby searches, do you show up?",
    title: "Let me help people find you",
    body: [
      "Hi, I'm Theseus. Let me ask you something.",
      "When someone nearby searches for a business like yours, on Google or in ChatGPT, do you show up?",
      "Lots of owners aren't sure, and that's completely normal. Finding out is my job.",
      "I'll check where you stand and show you the one thing to fix first.",
      "That's called SEO, which just means helping search engines show you to the right people.",
    ],
    button: { label: "Ask Theseus to check my site", path: "/", ask: "@Theseus Check how my business shows up in Google and in AI answers like ChatGPT." },
    done: used("seo"),
  },
  {
    id: "approvals",
    agent: "chief",
    subject: "Nothing goes out without your OK",
    preview: "What if the AI sends something I didn't want?",
    title: "You're always in charge",
    body: [
      "It's Alexander. Here's a worry lots of owners have, and it's a fair one.",
      "\"What if the AI sends something I didn't want?\"",
      "Not unless you say so. Anything we'd send or post waits on your Approvals page first.",
      "You can read it, edit it, approve it or say no.",
      "Later, once you trust someone with a job, you can switch them to autopilot. There's no rush.",
    ],
    button: { label: "See your approvals", path: "/approvals" },
    done: (u) => u.approvalsDone > 0,
  },
  {
    id: "routines",
    agent: "web",
    subject: "Put the weekly jobs on autopilot",
    preview: "Is there a job you dread every Monday?",
    title: "Let the team work on a schedule",
    body: [
      "Archon again, with a quick one.",
      "Is there a job you do every week that you secretly dread?",
      "A routine hands it to a teammate. You pick the days and the time, and they do it without being asked.",
      "The results wait for you in a chat, and anything that needs sending still waits for your OK.",
      "A nice first one: Irene checks your inbox every morning before you start.",
    ],
    button: { label: "Set up a routine", path: "/routines" },
    done: (u) => u.routines > 0,
  },
  {
    id: "text",
    agent: "chief",
    subject: "Reach your team from your phone",
    preview: "Out and about? Just text us.",
    title: "Your team, in your pocket",
    body: [
      "Hi, it's Alexander. Picture this: you're out on a job and a customer question pops into your head.",
      "You can just text us.",
      "Link your phone, and you can reach the team by text or Telegram from anywhere.",
      "We'll text you too when something's waiting for your OK, so nothing sits for days.",
      "Setup takes about a minute.",
    ],
    button: { label: "Link my phone", path: "/settings/text" },
    done: (u) => u.texting,
  },
  // Only in the weekly tips for paying customers, once the trial's tips are used up.
  {
    id: "faq",
    agent: "support",
    subject: "Answer the same question once, for good",
    preview: "Do you answer the same five questions every week?",
    title: "Let me build your FAQ",
    body: [
      "Irene here. Do you ever feel like you answer the same five questions every week?",
      "Let's answer them once, properly.",
      "I'll read your site and your emails, then write clear answers to the questions people ask most.",
      "Put them on your website, and I'll use them in my replies too.",
    ],
    button: { label: "Ask Irene to build an FAQ", path: "/", ask: "@Irene Build an FAQ from my website and the questions customers ask most." },
  },
  {
    id: "quotes",
    agent: "sales",
    subject: "Those quiet quotes could still say yes",
    preview: "Got a quote that went quiet?",
    title: "Let me follow up on your quotes",
    body: [
      "Midas here. Got a quote that went quiet?",
      "Most of the time, the customer got busy and forgot. It happens to everyone.",
      "I'll find the quotes with no reply and write a short, friendly nudge for each.",
      "You approve them, and they go out from your own email.",
    ],
    button: { label: "Ask Midas to follow up", path: "/", ask: "@Midas Follow up on quotes that haven't heard back yet." },
  },
  {
    id: "winback",
    agent: "email",
    subject: "Say hello to customers you miss",
    preview: "Think of a regular you haven't seen in a while.",
    title: "Let me bring past customers back",
    body: [
      "Cyrus here. Think of a regular you haven't seen in a while.",
      "They probably still like you. Often they just need a reason to come back.",
      "I'll write a warm hello for people like them, with a little reason to return.",
      "You'll see it before it goes anywhere.",
    ],
    button: { label: "Ask Cyrus for a win-back email", path: "/", ask: "@Cyrus Write a win-back email for customers we haven't seen in a while." },
  },
  {
    id: "keywords",
    agent: "seo",
    subject: "The words your customers search for",
    preview: "A little search secret from Theseus.",
    title: "Let me find your keywords",
    body: [
      "Theseus here, with a little search secret.",
      "Keywords are the words people type when they look for a business like yours.",
      "When your pages use the same words, Google finds it easier to show you to them.",
      "I'll find those words and tell you which page each one belongs on.",
    ],
    button: { label: "Ask Theseus for keywords", path: "/", ask: "@Theseus Find the keywords my customers search for." },
  },
  {
    id: "meetings",
    agent: "forms",
    subject: "Never lose a to-do from a call again",
    preview: "Ever forget half of what you promised by dinner?",
    title: "Let me take your meeting notes",
    body: [
      "Cleo here. Ever finish a great call and forget half of what you promised by dinner?",
      "Upload the recording, and I'll write a short summary with each to-do and who owns it.",
      "I can draft the follow-up email too, so it goes out while the call is still fresh.",
    ],
    button: { label: "Open meeting notes", path: "/meetings" },
  },
  {
    id: "report",
    agent: "chief",
    subject: "A one-page report on your week",
    preview: "It's Friday. How did the week really go?",
    title: "Let me write your weekly report",
    body: [
      "Alexander here. It's Friday afternoon. How did the week really go?",
      "Ask me, and I'll pull together what the team did and what needs you next week.",
      "Make it a routine, and it'll be waiting for you every Friday.",
    ],
    button: { label: "Ask Alexander for a report", path: "/", ask: "@Alexander Give me a short report on how this week went." },
  },
  {
    id: "extension",
    agent: "web",
    subject: "Send any web page to your team",
    preview: "Spot something online? Send it to us in one click.",
    title: "Bring the team into your browser",
    body: [
      "Archon here. Ever spot something online and think, \"the team should see this\"?",
      "With our Chrome extension, you can send any web page to us in one click.",
      "A new lead or a competitor's offer, for example. We read the page, so there's nothing to copy and paste.",
    ],
    button: { label: "Get the extension", path: "/settings/extension" },
  },
  {
    id: "teamemail",
    agent: "support",
    subject: "Your team has its own email address",
    preview: "Forward us anything, from any inbox.",
    title: "Email your team",
    body: [
      "Irene here. Did you know the team has its own email address?",
      "Forward us anything from any inbox, and we'll take it from there.",
      "Send a customer question, and I'll draft the answer for your OK.",
      "It's the fastest way to hand off a job when you're on the go.",
    ],
    button: { label: "Find your team's address", path: "/settings/email" },
  },
];

export const TRIAL_TOPICS = TOPICS.slice(0, 11).map((t) => t.id);

export const topicById = (id: string) => TOPICS.find((t) => t.id === id);

/** One tip, from its teammate. campaign: the email's kind, for the link's tags. */
export function tipEmail(o: TeamMail, topic: Topic, campaign: string, unsubscribeUrl: string): Email {
  const who = AGENTS[topic.agent].god;
  return renderEmail({
    subject: topic.subject,
    preview: topic.preview,
    title: topic.title,
    blocks: [fromBlock(o, topic.agent), ...topic.body.map((text): Block => ({ t: "p", text })), { t: "p", text: `Talk soon, ${who}` }],
    button: { label: topic.button.label, url: appLink(o, topic.button.path, campaign, topic.button.ask) },
    paste: false,
    footer: tipsFooter(o, unsubscribeUrl),
  });
}

// ─────────────── welcome ───────────────

/** Right after a workspace is made: meet the team. */
export function welcomeEmail(o: TeamMail, firstName = ""): Email {
  const hi = firstName ? `Hi ${clip(firstName, 40)}, I'm Alexander.` : "Hi, I'm Alexander.";
  return renderEmail({
    subject: `Meet your team at ${clip(o.workspace, 60)}`,
    preview: "Eight teammates, ready for their first job.",
    title: "Your team is here",
    blocks: [
      fromBlock(o, "chief"),
      { t: "p", text: `${hi} Welcome to your new team at ${clip(o.workspace, 50)}!` },
      { t: "p", text: "I'm the chief of staff, which means I keep everyone on track so you don't have to." },
      { t: "p", text: "Here's who you'll be working with:" },
      { t: "team", people: TEAM_ORDER.map((k) => ({ ...face(o, k), role: AGENTS[k].name })) },
      { t: "p", text: "To give someone a job, type @ and their name in a chat, like \"@Leo plan my posts\"." },
      { t: "p", text: "Not sure who to ask? Ask me, and I'll pass it along." },
      { t: "p", text: "Over the next two weeks, each of us will drop you a short note. Start small today and see how we work." },
      { t: "p", text: "Glad you're here, Alexander" },
    ],
    button: { label: "Say hi to your team", url: appLink(o, "/", "welcome", "@Alexander Hi! What should we do first?") },
    paste: false,
    footer: ownerFooter(o),
  });
}

// ─────────────── nudges ───────────────

/** A day after signup with no chat yet: three easy first jobs, each one click. */
export function firstChatEmail(o: TeamMail, unsubscribeUrl: string): Email {
  const c = "nudge_first_chat";
  return renderEmail({
    subject: "Want an easy first job for your team?",
    preview: "Three tiny ideas. Tap one and it's typed in for you.",
    title: "Here are a few easy ways to start",
    blocks: [
      fromBlock(o, "chief"),
      { t: "p", text: "Hi, it's Alexander. The team's all set up and itching to help." },
      { t: "p", text: "Starting is often the hardest part, so here are three tiny jobs. Tap one and it's typed in for you." },
      personBlock(o, "support", "can show you which emails need a reply today.", { label: "Try it", url: appLink(o, "/", c, "@Irene Please look at my inbox and tell me what needs a reply today.") }),
      personBlock(o, "social", "can write a post about your business for this week.", { label: "Try it", url: appLink(o, "/", c, "@Leo Write a post about my business for this week.") }),
      personBlock(o, "seo", "can check how your business shows up on Google.", { label: "Try it", url: appLink(o, "/", c, "@Theseus Check how my business shows up on Google.") }),
      { t: "p", text: "Nothing is sent or posted until you say so. Have fun poking around!" },
    ],
    button: { label: "Open your team", url: appLink(o, "/", c) },
    paste: false,
    footer: tipsFooter(o, unsubscribeUrl),
  });
}

/** Work has waited for the owner's OK for more than a day. */
export function approvalsWaitingEmail(o: TeamMail, w: { agent: AgentKey; count: number }, unsubscribeUrl: string): Email {
  const who = AGENTS[w.agent].god;
  return renderEmail({
    subject: w.count > 1 ? `${w.count} things are waiting for your OK` : `${who} has something ready for your OK`,
    preview: "It only takes a moment to look.",
    title: "Ready when you are",
    blocks: [
      fromBlock(o, w.agent),
      { t: "p", text: `Hi, it's ${who}. I finished something for you, and it's waiting for your OK.` },
      ...(w.count > 1 ? [{ t: "p" as const, text: `The team has ${w.count} things waiting in all.` }] : []),
      { t: "p", text: "Whenever you have a minute, take a look. You can approve it, change it or say no." },
    ],
    button: { label: "See what's waiting", url: appLink(o, "/approvals", "nudge_approvals") },
    paste: false,
    footer: tipsFooter(o, unsubscribeUrl),
  });
}

// ─────────────── after the trial ───────────────

/** Days after the trial ended. 4 is the first day trial_ended's own window is over, so the two never land together. */
export const WINBACK_DAYS = [4, 7, 14, 30] as const;
export type WinbackDay = (typeof WINBACK_DAYS)[number];

/** Some days after a trial ended with no plan. The last one says it's the last. `removal` is what will be deleted and when, if anything. */
export function winbackEmail(o: TeamMail, day: WinbackDay, unsubscribeUrl: string, removal: Removal | null = null): Email {
  const deleted = removal ? [removalLine(removal, o.timezone)] : [];
  const c = `winback_${day}`;
  const plan: Link = { label: "Pick a plan", url: appLink(o, "/billing", c) };
  const ws = clip(o.workspace, 50);
  const notes: Record<WinbackDay, { agent: AgentKey; subject: string; preview: string; title: string; body: string[]; paused: boolean }> = {
    4: {
      agent: "support",
      subject: "Your inbox misses us",
      preview: "It's been a few quiet days.",
      title: "I'm still here when you need me",
      body: [
        "Hi, it's Irene. It's been a few quiet days without you.",
        "I keep thinking about your inbox, and all those emails landing back on your plate.",
        KEPT_LINE,
        ...deleted,
        "Pick a plan, connect your inbox again, and I'll get right back to it.",
      ],
      paused: true,
    },
    7: {
      agent: "social",
      subject: "Your posts are waiting",
      preview: "A week's gone by. Have you posted?",
      title: "Ready to post again?",
      body: [
        "Hey, it's Leo. A week's gone by. Have you posted?",
        "No judgment at all. It's hard to keep up alone, and that's what I'm here for.",
        ...deleted,
        removal ? "Pick a plan before then, and your posts will be here when you're back." : "Pick a plan, and I can start again the day you're back.",
        KEPT_LINE,
      ],
      paused: true,
    },
    14: {
      agent: "chief",
      subject: "What we're keeping for you",
      preview: removal ? "And one date to know about." : "Your chats, knowledge and settings are saved.",
      title: "Your workspace is still here",
      body: [
        `Hi, it's Alexander, with a quick update on ${ws}.`,
        KEPT_LINE,
        ...deleted,
        ...(removal ? ["If you'd like to keep that too, pick a plan before then."] : []),
        "If the timing wasn't right, that's completely fine. We'll be here when it is.",
      ],
      paused: true,
    },
    30: {
      agent: "chief",
      subject: "One last note from your team",
      preview: "After this, we won't email you about your trial again.",
      title: "Thanks for trying us",
      body: [
        "Hi, it's Alexander, with one last note.",
        "Thank you for giving the team a try. This is the last email we'll send about your trial.",
        ...deleted,
        `${KEPT_LINE} If you ever want a hand, pick a plan and we'll be right there.`,
        "We hope business is going well.",
      ],
      paused: false,
    },
  };
  const n = notes[day];
  return renderEmail({
    subject: n.subject,
    preview: n.preview,
    title: n.title,
    blocks: [fromBlock(o, n.agent), facesBlock(o, n.paused), ...n.body.map((text): Block => ({ t: "p", text })), { t: "p", text: `Warmly, ${AGENTS[n.agent].god}` }],
    button: plan,
    paste: false,
    footer: tipsFooter(o, unsubscribeUrl),
  });
}

// ─────────────── billing ───────────────

/** Stripe couldn't take the payment and will try again. The team keeps working meanwhile. */
export function paymentFailedEmail(o: TeamMail): Email {
  return renderEmail({
    subject: "Your payment didn't go through",
    preview: "Don't worry, the team is still working.",
    title: "Let's sort out your payment",
    blocks: [
      fromBlock(o, "chief"),
      { t: "p", text: `Hi, it's Alexander. Your last payment for ${clip(o.workspace, 50)} didn't go through.` },
      { t: "p", text: "Please don't worry. It usually means a card expired or a bank was being careful." },
      { t: "p", text: "The team keeps working while we try again over the next few days." },
      { t: "p", text: "Updating your card now keeps everything running smoothly." },
    ],
    button: { label: "Update my card", url: appLink(o, "/billing", "payment_failed") },
    footer: { text: `Sent to ${o.email} because you own ${clip(o.workspace)} on Morning Telos. Billing emails always go to the owner.` },
  });
}
