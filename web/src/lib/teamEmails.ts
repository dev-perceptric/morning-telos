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
    preview: "The more we know, the better every answer gets.",
    title: "Tell us about your business",
    body: [
      "Hi again, it's Alexander. Here's the one thing that makes the whole team better at once: telling us about your business.",
      "Add your services, prices, hours and the questions customers ask most. Every teammate reads it before they answer, so replies sound like you and the facts are right.",
      "You can paste in a page from your website or type a few lines. A short list is plenty to start, and you can add more any time.",
    ],
    button: { label: "Add your business info", path: "/knowledge" },
    done: (u) => u.knowledge > 0,
  },
  {
    id: "apps",
    agent: "web",
    subject: "Let's connect your email and calendar",
    preview: "So the team can work where you already do.",
    title: "Connect your apps",
    body: [
      "Hi, I'm Archon. I connect your team to the tools you already use, like Gmail, Outlook, Google Calendar, Calendly and HubSpot.",
      "Once they're connected, Irene can read your inbox, Cleo can see your calendar and Midas can update your CRM. That's when the team starts saving you real hours.",
      "It takes about a minute per app, and you sign in with the app itself, so we never see your password. You can disconnect any app whenever you like.",
    ],
    button: { label: "Connect an app", path: "/integrations" },
    done: (u) => u.apps > 0,
  },
  {
    id: "support",
    agent: "support",
    subject: "I can take your inbox off your plate",
    preview: "Sorted every morning, with replies ready for your OK.",
    title: "Let me handle your inbox",
    body: [
      "Hi, I'm Irene, and I take care of customer support on your team.",
      "Most small business owners lose an hour or two a day to email. I can read your inbox each morning, sort what matters and write replies in your voice. You read them, tap approve, and they go out. Nothing is sent without your OK.",
      "Want to see how it works? Ask me to look at today's inbox. It only takes a minute.",
    ],
    button: { label: "Ask Irene to check my inbox", path: "/", ask: "@Irene Please look at my inbox and tell me what needs a reply today." },
    done: used("support"),
  },
  {
    id: "social",
    agent: "social",
    subject: "Your week of posts, ready by Monday",
    preview: "I'll plan and write them. You approve.",
    title: "Let me plan your posts",
    body: [
      "Hey, I'm Leo. I run social media for your team.",
      "Posting often is what helps people find you, but it's hard to keep up when you're busy running the business. Tell me what's going on this week and I'll plan the posts and write them in your brand's voice.",
      "You'll see every post before it goes live, and you can edit any of them. A good first step is a plan for next week, so you can see what I'd post.",
    ],
    button: { label: "Ask Leo for a week of posts", path: "/", ask: "@Leo Plan my social posts for next week." },
    done: (u) => u.agents.includes("social") || u.social,
  },
  {
    id: "forms",
    agent: "forms",
    subject: "Fewer no-shows, less back and forth",
    preview: "I'll book meetings and send the reminders.",
    title: "Let me handle your bookings",
    body: [
      "Hi, I'm Cleo. I look after forms, scheduling and meetings for your team.",
      "Missed appointments cost you money, and they're often just forgotten. I can send friendly reminder emails before each booking, so more people show up. I can also find open times, book meetings and turn your call notes into a short list of to-dos.",
      "Try asking me to set up reminders. It helps to tell me how far ahead you'd like them sent.",
    ],
    button: { label: "Ask Cleo to set up reminders", path: "/", ask: "@Cleo Help me set up reminder emails so fewer people miss their appointments." },
    done: used("forms"),
  },
  {
    id: "sales",
    agent: "sales",
    subject: "Let's find you some new customers",
    preview: "Leads that fit your business, with follow-ups ready.",
    title: "Let me find you leads",
    body: [
      "Hi, I'm Midas, the sales rep on your team.",
      "Tell me who your best customers are and I'll look for more people like them. For each lead, you'll get who they are, why they might need you and a short follow-up email you can send after you approve it.",
      "I'm also good at following up on quotes that went quiet. A friendly nudge a few days later wins back more jobs than you'd think.",
    ],
    button: { label: "Ask Midas for 10 leads", path: "/", ask: "@Midas Find 10 new leads for my business." },
    done: used("sales"),
  },
  {
    id: "email",
    agent: "email",
    subject: "Emails that bring customers back",
    preview: "Welcome series and win-back emails, in your voice.",
    title: "Let me write your email campaigns",
    body: [
      "Hi, I'm Cyrus. I write the emails that keep customers coming back.",
      "A short welcome series helps new customers feel looked after, and a win-back email reminds past customers you're still here. I'll write them in your voice and you approve them before anything is sent.",
      "Campaigns go out from your own inbox a few at a time, so they feel personal and land in the inbox. A welcome series is usually the best place to start.",
    ],
    button: { label: "Ask Cyrus for a welcome series", path: "/", ask: "@Cyrus Write a welcome email series for new customers." },
    done: used("email"),
  },
  {
    id: "seo",
    agent: "seo",
    subject: "How do people find you on Google and ChatGPT?",
    preview: "I'll check, and show you what to fix first.",
    title: "Let me help people find you",
    body: [
      "Hi, I'm Theseus, the SEO specialist on your team. SEO just means helping search engines show your business to people who are looking for it.",
      "More and more people ask AI apps like ChatGPT for a good local business, as well as searching on Google. I can check how you show up in both, find the words your customers search for and plan pages that answer their questions.",
      "A quick check is a good place to start, so you can see where you stand today.",
    ],
    button: { label: "Ask Theseus to check my site", path: "/", ask: "@Theseus Check how my business shows up in Google and in AI answers like ChatGPT." },
    done: used("seo"),
  },
  {
    id: "approvals",
    agent: "chief",
    subject: "Nothing goes out without your OK",
    preview: "Here's how approvals keep you in charge.",
    title: "You're always in charge",
    body: [
      "It's Alexander again. A common worry with an AI team is that it might send something you didn't want. Here's how we make sure that never happens.",
      "Whenever a teammate wants to send an email, publish a post or change something in one of your apps, it waits on your Approvals page first. You can read it, edit it, say yes or say no.",
      "Once you trust a teammate with a kind of job, you can turn on autopilot for them in their settings. Most owners start with approvals on, so they can get a feel for how we work.",
    ],
    button: { label: "See your approvals", path: "/approvals" },
    done: (u) => u.approvalsDone > 0,
  },
  {
    id: "routines",
    agent: "web",
    subject: "Put the weekly jobs on autopilot",
    preview: "Set it once and the team does it on schedule.",
    title: "Let the team work on a schedule",
    body: [
      "Hi, it's Archon. Some jobs come back every week, like checking reviews, planning posts or sending a Monday report.",
      "A routine lets a teammate do a job on the days and at the time you pick, without you asking each time. You'll find the results waiting in a chat, and anything that needs sending still waits for your OK.",
      "A good first routine is a short morning check of your inbox with Irene, so you start each day knowing what needs you.",
    ],
    button: { label: "Set up a routine", path: "/routines" },
    done: (u) => u.routines > 0,
  },
  {
    id: "text",
    agent: "chief",
    subject: "Reach your team from your phone",
    preview: "Text or Telegram us, wherever you are.",
    title: "Your team, in your pocket",
    body: [
      "Hi, it's Alexander. You don't need to open your laptop to get help from the team.",
      "Link your phone and you can text us, or message us on Telegram, from the job site or the car. We can also text you when something is waiting for your OK, so it never sits for days.",
      "It takes about a minute to set up in Settings.",
    ],
    button: { label: "Link my phone", path: "/settings/text" },
    done: (u) => u.texting,
  },
  // Only in the weekly tips for paying customers, once the trial's tips are used up.
  {
    id: "faq",
    agent: "support",
    subject: "Answer the same question once, for good",
    preview: "I'll build an FAQ from your website and emails.",
    title: "Let me build your FAQ",
    body: [
      "Hi, it's Irene. If customers keep asking the same few questions, an FAQ saves you time on every one of them.",
      "I can read your website and the emails you get, then write clear answers to the questions that come up most. You can put the answers on your site, and I'll use them when I reply to customers too.",
    ],
    button: { label: "Ask Irene to build an FAQ", path: "/", ask: "@Irene Build an FAQ from my website and the questions customers ask most." },
  },
  {
    id: "quotes",
    agent: "sales",
    subject: "Those quiet quotes could still say yes",
    preview: "A friendly follow-up wins back more jobs.",
    title: "Let me follow up on your quotes",
    body: [
      "Hi, it's Midas. When a quote goes quiet, it usually means the customer got busy and forgot.",
      "I can find the quotes that haven't heard back and write a short, friendly follow-up for each one. You approve them, and they go out from your own email.",
    ],
    button: { label: "Ask Midas to follow up", path: "/", ask: "@Midas Follow up on quotes that haven't heard back yet." },
  },
  {
    id: "winback",
    agent: "email",
    subject: "Say hello to customers you haven't seen in a while",
    preview: "A win-back email, written in your voice.",
    title: "Let me bring past customers back",
    body: [
      "Hi, it's Cyrus. Past customers already know and like you, so they're often the easiest people to win back.",
      "I can write a warm win-back email for people you haven't seen in a while, with a reason to come back. You'll see it before it goes anywhere.",
    ],
    button: { label: "Ask Cyrus for a win-back email", path: "/", ask: "@Cyrus Write a win-back email for customers we haven't seen in a while." },
  },
  {
    id: "keywords",
    agent: "seo",
    subject: "The words your customers search for",
    preview: "I'll find them, so your pages match.",
    title: "Let me find your keywords",
    body: [
      "Hi, it's Theseus. Keywords are the words people type when they look for a business like yours.",
      "When your pages use the same words your customers use, search engines find it easier to show you to them. I can find those words and suggest which page each one belongs on.",
    ],
    button: { label: "Ask Theseus for keywords", path: "/", ask: "@Theseus Find the keywords my customers search for." },
  },
  {
    id: "meetings",
    agent: "forms",
    subject: "Never lose a to-do from a call again",
    preview: "I'll take the notes and send the follow-up.",
    title: "Let me take your meeting notes",
    body: [
      "Hi, it's Cleo. After a call, it's easy to forget who promised what.",
      "Upload a recording of the call and I'll write a short summary with each to-do and who owns it. I can draft the follow-up email too, so it goes out while the call is still fresh.",
    ],
    button: { label: "Open meeting notes", path: "/meetings" },
  },
  {
    id: "report",
    agent: "chief",
    subject: "A one-page report on your week",
    preview: "Ask me any Friday and I'll pull it together.",
    title: "Let me write your weekly report",
    body: [
      "Hi, it's Alexander. Once a week it helps to step back and look at how things went.",
      "Ask me for a weekly report and I'll pull together what the team did, the numbers that changed and what needs your attention next week. You can make it a routine, so it's waiting for you every Friday.",
    ],
    button: { label: "Ask Alexander for a report", path: "/", ask: "@Alexander Give me a short report on how this week went." },
  },
  {
    id: "extension",
    agent: "web",
    subject: "Send any web page to your team",
    preview: "One click from Chrome.",
    title: "Bring the team into your browser",
    body: [
      "Hi, it's Archon. With our Chrome extension, you can send any web page to your team in one click.",
      "It's handy when you spot a lead, a competitor's offer or an article worth sharing. The team reads the page, so you don't have to copy and paste anything.",
    ],
    button: { label: "Get the extension", path: "/settings/extension" },
  },
  {
    id: "teamemail",
    agent: "support",
    subject: "Your team has its own email address",
    preview: "Forward anything and we'll take it from there.",
    title: "Email your team",
    body: [
      "Hi, it's Irene. Your team has its own email address, so you can forward us anything from any inbox.",
      "Forward a customer question and I'll draft the answer for your OK. It's often the fastest way to hand over a job while you're on the go.",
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
      { t: "p", text: `${hi} I'm the chief of staff on your new team at ${clip(o.workspace)}, and I'll keep everyone on track for you, so you can spend less time on busywork and more time on the work you love.` },
      { t: "p", text: "Here's who you'll be working with:" },
      { t: "team", people: TEAM_ORDER.map((k) => ({ ...face(o, k), role: AGENTS[k].name })) },
      { t: "p", text: "To give someone a job, type @ and their name in a chat, like \"@Leo plan my posts for next week\". If you're not sure who to ask, ask me and I'll pass it along." },
      { t: "p", text: "A good first step is a small job, so you can see how we work before you hand over anything big. Over the next couple of weeks, each of us will send you a short note about what we can do." },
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
    preview: "Three ideas that each take a minute.",
    title: "Here are a few easy ways to start",
    blocks: [
      fromBlock(o, "chief"),
      { t: "p", text: "Hi, it's Alexander. The team is all set up, and we're keen to help. Starting is often the hardest part, so here are three small jobs. Tap one and the message is typed in for you." },
      personBlock(o, "support", "can show you which emails need a reply today.", { label: "Try it", url: appLink(o, "/", c, "@Irene Please look at my inbox and tell me what needs a reply today.") }),
      personBlock(o, "social", "can write a post about your business for this week.", { label: "Try it", url: appLink(o, "/", c, "@Leo Write a post about my business for this week.") }),
      personBlock(o, "seo", "can check how your business shows up on Google.", { label: "Try it", url: appLink(o, "/", c, "@Theseus Check how my business shows up on Google.") }),
      { t: "p", text: "Nothing is sent or posted until you say so, so feel free to explore." },
    ],
    button: { label: "Open your team", url: appLink(o, "/", c) },
    paste: false,
    footer: tipsFooter(o, unsubscribeUrl),
  });
}

/** Work has waited for the owner's OK for more than a day. */
export function approvalsWaitingEmail(o: TeamMail, w: { agent: AgentKey; count: number }, unsubscribeUrl: string): Email {
  const who = AGENTS[w.agent].god;
  const more = w.count > 1 ? ` There are ${w.count} things waiting in all.` : "";
  return renderEmail({
    subject: w.count > 1 ? `${w.count} things are waiting for your OK` : `${who} has something ready for your OK`,
    preview: "It only takes a moment to look.",
    title: "Ready when you are",
    blocks: [
      fromBlock(o, w.agent),
      { t: "p", text: `Hi, it's ${who}. I finished something for you, and it's waiting for your OK before it goes anywhere.${more}` },
      { t: "p", text: "Take a look when you have a moment. You can approve it, change it first or say no." },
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

/** Some days after a trial ended with no plan. The last one says it's the last. */
export function winbackEmail(o: TeamMail, day: WinbackDay, unsubscribeUrl: string): Email {
  const c = `winback_${day}`;
  const plan: Link = { label: "Pick a plan", url: appLink(o, "/billing", c) };
  const notes: Record<WinbackDay, { agent: AgentKey; subject: string; preview: string; title: string; body: string[]; paused: boolean }> = {
    4: {
      agent: "support",
      subject: "Your inbox misses us",
      preview: "I'd be glad to pick up where we left off.",
      title: "I'm still here when you need me",
      body: [
        `Hi, it's Irene. Since your trial for ${clip(o.workspace)} ended, the team has been paused, so emails are back on your plate.`,
        "If you'd like a hand again, pick a plan and I'll get straight back to sorting your inbox and writing replies for your OK. Everything you set up is saved, so there's nothing to redo.",
      ],
      paused: true,
    },
    7: {
      agent: "social",
      subject: "Your posts are waiting",
      preview: "Your brand and your plans are all saved.",
      title: "Ready to post again?",
      body: [
        "Hey, it's Leo. It's been a week, and I've been thinking about your posts.",
        "Posting regularly is one of the easiest ways to stay in front of customers, and it's tough to keep up alone. Your brand and everything you told us are still saved, so I can start again the day you come back.",
      ],
      paused: true,
    },
    14: {
      agent: "chief",
      subject: "Your setup is saved, whenever you're ready",
      preview: "Pick up right where you left off.",
      title: "We kept everything for you",
      body: [
        `Hi, it's Alexander. I wanted to let you know that your chats, knowledge and settings for ${clip(o.workspace)} are all still saved.`,
        "If the timing wasn't right, that's completely fine. When you're ready, pick a plan and the whole team picks up where we left off.",
      ],
      paused: true,
    },
    30: {
      agent: "chief",
      subject: "One last note from your team",
      preview: "After this, we won't email you about your trial again.",
      title: "Thanks for trying us",
      body: [
        "Hi, it's Alexander, with one last note. Thank you for giving the team a try.",
        "This is the last email we'll send about your trial. Your workspace stays saved, so if you ever want help with your inbox, posts, bookings or leads, you can pick a plan and we'll be right there. We hope business is going well.",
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
    preview: "The team is still working. Here's how to fix it.",
    title: "Let's sort out your payment",
    blocks: [
      fromBlock(o, "chief"),
      { t: "p", text: `Hi, it's Alexander. Your last payment for ${clip(o.workspace)} didn't go through. This happens a lot when a card expires or a bank blocks a charge, so please don't worry.` },
      { t: "p", text: "The team is still working for you while our payment provider tries again over the next few days. Updating your card now keeps everything running without a break." },
    ],
    button: { label: "Update my card", url: appLink(o, "/billing", "payment_failed") },
    footer: { text: `Sent to ${o.email} because you own ${clip(o.workspace)} on Morning Telos. Billing emails always go to the owner.` },
  });
}
