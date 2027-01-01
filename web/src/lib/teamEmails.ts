// The emails that teach an owner what Telos can do. Each one shows one thing to try, with one button. Which one is due
// when: src/lib/lifecycle.ts. Sent by the hourly lifecycle_emails job (src/lib/lifecycleSend.ts).
//
// The picture: public/img/email/telos.png, served from the app's own address. PNG because Outlook shows no WebP, and a
// full https address because email has no relative paths. The older pictures next to it are in emails already sent.
//
// Links carry utm tags so PostHog can tell which email brought someone back. A link with ask= opens Home with that
// message typed in the box (src/lib/emailLinks.ts). It's never sent until the person sends it.

import { renderEmail, type Block, type Email, type Link } from "./emailKit.ts";
import { KEPT_LINE, removalLine, type Removal } from "./removal.ts";
import { AGENTS, LEAD, type AgentKey } from "./team.ts";

/** What one email needs about its owner. The same shape as OwnerMail in emails.ts. */
export type TeamMail = { email: string; workspace: string; appUrl: string; timezone: string };

const clip = (s: string, max = 80) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}...` : s);

/** Telos's round email picture. Gray while the plan is over. */
export const faceUrl = (appUrl: string, paused = false) => `${appUrl}/img/email/telos${paused ? "-paused" : ""}.png`;

const NAME = AGENTS[LEAD].god;

/** The row at the top: who the email is from. */
export const fromBlock = (o: { appUrl: string }, paused = false): Block => ({ t: "from", name: NAME, role: AGENTS[LEAD].name, img: faceUrl(o.appUrl, paused) });

/** A small job to hand over, with a link that types it in. */
export const jobBlock = (o: { appUrl: string }, text: string, link?: Link): Block => ({ t: "person", name: NAME, img: faceUrl(o.appUrl), text, ...(link ? { link } : {}) });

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
  /** The areas that have done any work, by what was made (areasDone in lifecycleDb.ts). */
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
  /** Someone in the workspace texts or uses Telegram with Telos. */
  texting: boolean;
  /** A social account is connected. */
  social: boolean;
  /** Emails already sent to this workspace lately, newest first. key: the DueEmail.periodKey it went out under. */
  sent: { kind: string; key?: string; at: string }[];
};

export type Topic = {
  id: string;
  agent: AgentKey;
  subject: string;
  preview: string;
  title: string;
  /** Telos's own words, one paragraph each. */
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
    subject: "Teach me your business in 5 minutes",
    preview: "If a customer asked me your prices, would I know?",
    title: "Tell me about your business",
    body: [
      "Hi again, it's Telos. Quick question for you.",
      "If a customer asked me your prices right now, would I know the answer?",
      "Let's make sure I do. Add your services, prices and hours to Knowledge.",
      "I read it before I answer anyone, so replies sound like you and the facts are right.",
      "A short list is plenty to start. You can paste a page from your website if that's easier.",
    ],
    button: { label: "Add your business info", path: "/knowledge" },
    done: (u) => u.knowledge > 0,
  },
  {
    id: "apps",
    agent: "web",
    subject: "Let's connect your email and calendar",
    preview: "Right now, I can't see your inbox.",
    title: "Connect your apps",
    body: [
      "Hi, it's Telos, with one small thing that makes a big difference.",
      "Right now, I can't see your inbox or your calendar.",
      "Connect Gmail or Outlook, and Google Calendar or Calendly. Each one takes about a minute.",
      "You sign in with the app itself, so I never see your password.",
      "That's when I can start saving you real hours.",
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
      "Hi, it's Telos. Can I paint you a picture?",
      "It's 9 PM. You're finally on the couch, and 40 emails are still waiting for you.",
      "Now picture this instead: you open your inbox and the replies are already written, in your voice.",
      "You read each one and tap approve. Nothing goes out without your approval.",
      "Want to try it on today's inbox? It takes about a minute.",
    ],
    button: { label: "Ask Telos to check my inbox", path: "/", ask: "Please look at my inbox and tell me what needs a reply today." },
    done: used("support"),
  },
  {
    id: "social",
    agent: "social",
    subject: "Your week of posts, ready by Monday",
    preview: "Be honest: when did you last post?",
    title: "Let me plan your posts",
    body: [
      "Hey, Telos here. Be honest: when did you last post?",
      "If it's been a while, you're in good company. Posting is the first thing to slip when work gets busy.",
      "So let me take it. Tell me what's going on this week, and I'll plan and write the posts.",
      "You'll see every post before it goes live, and you can change any of them.",
      "Start small. Ask me for next week's plan and see what you think.",
    ],
    button: { label: "Ask Telos for a week of posts", path: "/", ask: "Plan my social posts for next week." },
    done: (u) => u.agents.includes("social") || u.social,
  },
  {
    id: "forms",
    agent: "forms",
    subject: "Fewer no-shows, less back and forth",
    preview: "You know that feeling when a booking doesn't show?",
    title: "Let me handle your bookings",
    body: [
      "Hi, it's Telos. You know that feeling when your 2 o'clock just doesn't show up?",
      "Most of the time, life got busy and they forgot.",
      "A friendly reminder the day before fixes a lot of that, and I can send those for you.",
      "I can also find open times, book meetings and turn your call notes into to-dos.",
      "Tell me how far ahead you'd like reminders sent, and I'll turn it into an automation that runs by itself.",
    ],
    button: { label: "Ask Telos to set up reminders", path: "/", ask: "Help me set up reminder emails so fewer people miss their appointments." },
    done: used("forms"),
  },
  {
    id: "sales",
    agent: "sales",
    subject: "Let's find you some new customers",
    preview: "Think about your favorite customer for a second.",
    title: "Let me find you leads",
    body: [
      "Hi, it's Telos. Think about your favorite customer for a second. Wouldn't ten more like them be nice?",
      "Tell me who they are, and I'll go find people who look a lot like them.",
      "For each lead, you'll get why they might need you and a short email to say hello.",
      "Nothing is sent until you approve it.",
    ],
    button: { label: "Ask Telos for 10 leads", path: "/", ask: "Find 10 new leads for my business." },
    done: used("sales"),
  },
  {
    id: "email",
    agent: "email",
    subject: "Emails that bring customers back",
    preview: "Your past customers already like you.",
    title: "Let me write your email campaigns",
    body: [
      "Hi, it's Telos. Here's something worth remembering: your past customers already like you.",
      "Sometimes they just need a friendly reminder that you're still here.",
      "I write those emails in your voice, from a welcome series to a hello for old friends.",
      "They go out from your own inbox a few at a time, so they feel personal.",
      "A welcome series for new customers is usually the best place to start.",
    ],
    button: { label: "Ask Telos for a welcome series", path: "/", ask: "Write a welcome email series for new customers." },
    done: used("email"),
  },
  {
    id: "seo",
    agent: "seo",
    subject: "Do people find you on Google and ChatGPT?",
    preview: "When someone nearby searches, do you show up?",
    title: "Let me help people find you",
    body: [
      "Hi, it's Telos. Let me ask you something.",
      "When someone nearby searches for a business like yours, on Google or in ChatGPT, do you show up?",
      "Lots of owners aren't sure, and that's completely normal. Finding out is my job.",
      "I'll check where you stand and show you the one thing to fix first.",
      "That's called SEO, which just means helping search engines show you to the right people.",
    ],
    button: { label: "Ask Telos to check my site", path: "/", ask: "Check how my business shows up in Google and in AI answers like ChatGPT." },
    done: used("seo"),
  },
  {
    id: "approvals",
    agent: "chief",
    subject: "Nothing goes out without your approval",
    preview: "What if the AI sends something I didn't want?",
    title: "You're always in charge",
    body: [
      "It's Telos. Here's a worry lots of owners have, and it's a fair one.",
      "\"What if the AI sends something I didn't want?\"",
      "Not unless you say so. Anything I'd send or post waits on your Approvals page first.",
      "You can read it, edit it, approve it or say no.",
      "Later, once you trust how I work, you can switch me to autopilot in Settings. There's no rush.",
    ],
    button: { label: "See your approvals", path: "/approvals" },
    done: (u) => u.approvalsDone > 0,
  },
  {
    id: "routines",
    agent: "web",
    subject: "The job you dread every Monday",
    preview: "I can do it by itself from now on.",
    title: "Let's automate one job",
    body: [
      "Telos again, with a quick one.",
      "Is there a job you do every week that you secretly dread?",
      "Tell me about it in a chat, and I'll turn it into an automation. You check it on one screen and turn it on.",
      "It starts on the days you pick, or when something happens, like a new form coming in.",
      "A nice first one: every morning, I check your inbox and list what needs a reply.",
    ],
    button: { label: "Automate my first job", path: "/", ask: "Every weekday at 8 AM, look at my inbox and list what needs a reply." },
    done: (u) => u.routines > 0,
  },
  {
    id: "text",
    agent: "chief",
    subject: "Reach Telos from your phone",
    preview: "Out and about? Just text me.",
    title: "Telos, in your pocket",
    body: [
      "Hi, it's Telos. Picture this: you're out on a job and a customer question pops into your head.",
      "You can just text me.",
      "Link your phone, and you can reach me by text or Telegram from anywhere.",
      "I'll text you too when something's waiting for your approval, so nothing sits for days.",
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
      "Telos here. Do you ever feel like you answer the same five questions every week?",
      "Let's answer them once, properly.",
      "I'll read your site and your emails, then write clear answers to the questions people ask most.",
      "Put them on your website, and I'll use them in my replies too.",
    ],
    button: { label: "Ask Telos to build an FAQ", path: "/", ask: "Build an FAQ from my website and the questions customers ask most." },
  },
  {
    id: "quotes",
    agent: "sales",
    subject: "Those quiet quotes could still say yes",
    preview: "Got a quote that went quiet?",
    title: "Let me follow up on your quotes",
    body: [
      "Telos here. Got a quote that went quiet?",
      "Most of the time, the customer got busy and forgot. It happens to everyone.",
      "I'll find the quotes with no reply and write a short, friendly nudge for each.",
      "You approve them, and they go out from your own email.",
    ],
    button: { label: "Ask Telos to follow up", path: "/", ask: "Follow up on quotes that haven't heard back yet." },
  },
  {
    id: "winback",
    agent: "email",
    subject: "Say hello to customers you miss",
    preview: "Think of a regular you haven't seen in a while.",
    title: "Let me bring past customers back",
    body: [
      "Telos here. Think of a regular you haven't seen in a while.",
      "They probably still like you. Often they just need a reason to come back.",
      "I'll write a warm hello for people like them, with a little reason to return.",
      "You'll see it before it goes anywhere.",
    ],
    button: { label: "Ask Telos for a win-back email", path: "/", ask: "Write a win-back email for customers we haven't seen in a while." },
  },
  {
    id: "keywords",
    agent: "seo",
    subject: "The words your customers search for",
    preview: "A little search secret from Telos.",
    title: "Let me find your keywords",
    body: [
      "Telos here, with a little search secret.",
      "Keywords are the words people type when they look for a business like yours.",
      "When your pages use the same words, Google finds it easier to show you to them.",
      "I'll find those words and tell you which page each one belongs on.",
    ],
    button: { label: "Ask Telos for keywords", path: "/", ask: "Find the keywords my customers search for." },
  },
  {
    id: "meetings",
    agent: "forms",
    subject: "Never lose a to-do from a call again",
    preview: "Ever forget half of what you promised by dinner?",
    title: "Let me take your meeting notes",
    body: [
      "Telos here. Ever finish a great call and forget half of what you promised by dinner?",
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
      "Telos here. It's Friday afternoon. How did the week really go?",
      "Ask me, and I'll pull together what got done and what needs you next week.",
      "Ask me to do it every week, and it'll be waiting for you each Friday.",
    ],
    button: { label: "Ask Telos for a report", path: "/", ask: "Give me a short report on how this week went." },
  },
  {
    id: "extension",
    agent: "web",
    subject: "Send any web page to Telos",
    preview: "Spot something online? Send it to me in one click.",
    title: "Take me with you in your browser",
    body: [
      "Telos here. Ever spot something online and think, \"Telos should see this\"?",
      "With our Chrome extension, you can send any web page to me in one click.",
      "A new lead or a competitor's offer, for example. I read the page, so there's nothing to copy and paste.",
    ],
    button: { label: "Get the extension", path: "/settings/extension" },
  },
  {
    id: "teamemail",
    agent: "support",
    subject: "I have my own email address",
    preview: "Forward me anything, from any inbox.",
    title: "Email Telos",
    body: [
      "Telos here. Did you know I have my own email address?",
      "Forward me anything from any inbox, and I'll take it from there.",
      "Send a customer question, and I'll draft the answer for your approval.",
      "It's the fastest way to hand off a job when you're on the go.",
    ],
    button: { label: "Find the address", path: "/settings/email" },
  },
];

export const TRIAL_TOPICS = TOPICS.slice(0, 11).map((t) => t.id);

export const topicById = (id: string) => TOPICS.find((t) => t.id === id);

/** One tip. campaign: the email's kind, for the link's tags. */
export function tipEmail(o: TeamMail, topic: Topic, campaign: string, unsubscribeUrl: string): Email {
  return renderEmail({
    subject: topic.subject,
    preview: topic.preview,
    title: topic.title,
    blocks: [fromBlock(o), ...topic.body.map((text): Block => ({ t: "p", text })), { t: "p", text: `Talk soon, ${NAME}` }],
    button: { label: topic.button.label, url: appLink(o, topic.button.path, campaign, topic.button.ask) },
    paste: false,
    footer: tipsFooter(o, unsubscribeUrl),
  });
}

// ─────────────── welcome ───────────────

/** Right after a workspace is made: meet Telos. */
export function welcomeEmail(o: TeamMail, firstName = ""): Email {
  const hi = firstName ? `Hi ${clip(firstName, 40)}, I'm Telos.` : "Hi, I'm Telos.";
  return renderEmail({
    subject: `Meet Telos at ${clip(o.workspace, 60)}`,
    preview: "One assistant for your email, leads, meetings and posts.",
    title: "Hi, I'm your new assistant",
    blocks: [
      fromBlock(o),
      { t: "p", text: `${hi} I'm the AI assistant for ${clip(o.workspace, 50)}, and I'm here to take work off your plate.` },
      { t: "p", text: "Tell me what you need in a chat, the way you'd tell a person. Here are a few things I can do:" },
      { t: "list", items: ["Answer your email and write replies in your voice", "Follow up with leads and quotes", "Book meetings and send the notes", "Write your posts and email campaigns"] },
      { t: "p", text: "When a job keeps coming back, I can turn it into an automation, so it runs by itself." },
      { t: "p", text: "Nothing goes out until you say yes. Start with one small job today and see how it feels." },
      { t: "p", text: "Glad you're here, Telos" },
    ],
    button: { label: "Say hi to Telos", url: appLink(o, "/", "welcome", "Hi! What should we do first?") },
    paste: false,
    footer: ownerFooter(o),
  });
}

// ─────────────── nudges ───────────────

/** A day after signup with no chat yet: three easy first jobs, each one click. */
export function firstChatEmail(o: TeamMail, unsubscribeUrl: string): Email {
  const c = "nudge_first_chat";
  return renderEmail({
    subject: "Want an easy first job for Telos?",
    preview: "Three tiny ideas. Tap one and it's typed in for you.",
    title: "Here are a few easy ways to start",
    blocks: [
      fromBlock(o),
      { t: "p", text: "Hi, it's Telos. I'm all set up and ready to help." },
      { t: "p", text: "Starting is often the hardest part, so here are three tiny jobs. Tap one and it's typed in for you." },
      jobBlock(o, "I can show you which emails need a reply today.", { label: "Try it", url: appLink(o, "/", c, "Please look at my inbox and tell me what needs a reply today.") }),
      jobBlock(o, "I can write a post about your business for this week.", { label: "Try it", url: appLink(o, "/", c, "Write a post about my business for this week.") }),
      jobBlock(o, "I can check how your business shows up on Google.", { label: "Try it", url: appLink(o, "/", c, "Check how my business shows up on Google.") }),
      { t: "p", text: "Nothing is sent or posted until you say so. Have fun poking around!" },
    ],
    button: { label: "Open Telos", url: appLink(o, "/", c) },
    paste: false,
    footer: tipsFooter(o, unsubscribeUrl),
  });
}

/** Work has waited for the owner's approval for more than a day. */
export function approvalsWaitingEmail(o: TeamMail, w: { count: number }, unsubscribeUrl: string): Email {
  return renderEmail({
    subject: w.count > 1 ? `${w.count} things are waiting for your approval` : "I have something ready for your approval",
    preview: "It only takes a moment to look.",
    title: "Ready when you are",
    blocks: [
      fromBlock(o),
      { t: "p", text: `Hi, it's ${NAME}. I finished something for you, and it's waiting for your approval.` },
      ...(w.count > 1 ? [{ t: "p" as const, text: `There are ${w.count} things waiting in all.` }] : []),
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
  const notes: Record<WinbackDay, { subject: string; preview: string; title: string; body: string[]; paused: boolean }> = {
    4: {
      subject: "Your inbox misses me",
      preview: "It's been a few quiet days.",
      title: "I'm still here when you need me",
      body: [
        "Hi, it's Telos. It's been a few quiet days without you.",
        "I keep thinking about your inbox, and all those emails landing back on your plate.",
        KEPT_LINE,
        ...deleted,
        "Pick a plan, connect your inbox again, and I'll get right back to it.",
      ],
      paused: true,
    },
    7: {
      subject: "Your posts are waiting",
      preview: "A week's gone by. Have you posted?",
      title: "Ready to post again?",
      body: [
        "Hey, it's Telos. A week's gone by. Have you posted?",
        "No judgment at all. It's hard to keep up alone, and that's what I'm here for.",
        ...deleted,
        removal ? "Pick a plan before then, and your posts will be here when you're back." : "Pick a plan, and I can start again the day you're back.",
        KEPT_LINE,
      ],
      paused: true,
    },
    14: {
      subject: "What we're keeping for you",
      preview: removal ? "And one date to know about." : "Your chats, knowledge and settings are saved.",
      title: "Your workspace is still here",
      body: [
        `Hi, it's Telos, with a quick update on ${ws}.`,
        KEPT_LINE,
        ...deleted,
        ...(removal ? ["If you'd like to keep that too, pick a plan before then."] : []),
        "If the timing wasn't right, that's completely fine. I'll be here when it is.",
      ],
      paused: true,
    },
    30: {
      subject: "One last note from Telos",
      preview: "After this, I won't email you about your trial again.",
      title: "Thanks for trying Morning Telos",
      body: [
        "Hi, it's Telos, with one last note.",
        "Thank you for giving me a try. This is the last email I'll send about your trial.",
        ...deleted,
        `${KEPT_LINE} If you ever want a hand, pick a plan and I'll be right there.`,
        "I hope business is going well.",
      ],
      paused: false,
    },
  };
  const n = notes[day];
  return renderEmail({
    subject: n.subject,
    preview: n.preview,
    title: n.title,
    blocks: [fromBlock(o, n.paused), ...n.body.map((text): Block => ({ t: "p", text })), { t: "p", text: `Warmly, ${NAME}` }],
    button: plan,
    paste: false,
    footer: tipsFooter(o, unsubscribeUrl),
  });
}

// ─────────────── billing ───────────────

/** Stripe couldn't take the payment and will try again. Telos keeps working meanwhile. */
export function paymentFailedEmail(o: TeamMail): Email {
  return renderEmail({
    subject: "Your payment didn't go through",
    preview: "Don't worry, I'm still working.",
    title: "Let's sort out your payment",
    blocks: [
      fromBlock(o),
      { t: "p", text: `Hi, it's Telos. Your last payment for ${clip(o.workspace, 50)} didn't go through.` },
      { t: "p", text: "Please don't worry. It usually means a card expired or a bank was being careful." },
      { t: "p", text: "I'll keep working while we try again over the next few days." },
      { t: "p", text: "Updating your card now keeps everything running smoothly." },
    ],
    button: { label: "Update my card", url: appLink(o, "/billing", "payment_failed") },
    footer: { text: `Sent to ${o.email} because you own ${clip(o.workspace)} on Morning Telos. Billing emails always go to the owner.` },
  });
}
