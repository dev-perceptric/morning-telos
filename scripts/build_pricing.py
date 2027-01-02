#!/usr/bin/env python3
"""Builds the pricing page, site/pricing/. Every price and limit is read from web/src/lib/plans.ts, the file Stripe's
prices are made from, so the page can't promise a price we don't charge. Run it after changing a plan.
Usage: python3 scripts/build_pricing.py"""
import json
import re
import subprocess

import build_agent
import build_service as B
import build_solutions as S
import build_use_case as U
from agents import JOBS as WORK

URL = "https://morningtelos.com/pricing/"
SIGN_UP = "https://chat.morningtelos.com/#signup"
READ = """import * as p from './web/src/lib/plans.ts';
const out = { days: p.TRIAL_DAYS, packs: p.PACK_IDS.map((k) => p.CREDIT_PACKS[k]), plans: {} };
for (const k of ['trial', ...p.PAID_PLANS]) out.plans[k] = { ...p.PLANS[k], credits: p.monthlyCredits(k) };
console.log(JSON.stringify(out));"""
DATA = json.loads(subprocess.run(["node", "--no-warnings", "--input-type=module", "-e", READ], cwd=B.ROOT.parent, check=True, capture_output=True, text=True).stdout)
TRIAL, BASE, *BIGGER = DATA["plans"].values()
SIZES = [BASE, *BIGGER]
SMALL, BIG = DATA["packs"]
DAYS = DATA["days"]
num = "{:,}".format

TITLE = f"Pricing: One AI Assistant for Your Company, ${BASE['price']} a Month | Morning Telos"
DESC = f"Try Telos free for {DAYS} days with only an email address. Then it's ${BASE['price']} a month for your whole team, with {num(BASE['credits'])} credits. Cancel anytime."

# What the price card lists: a line icon on a 24 by 24 grid, what it is, a line about it, and the apps to show.
INCLUDED = [
    ('<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6M16 4.8a3.5 3.5 0 010 6.4M18 14.6c2.1.8 3.5 2.7 3.5 5.4"/>', "Your whole team", "Invite everyone you work with. There&rsquo;s no charge per person.", ()),
    ('<path d="M9 3v5M15 3v5M6 8h12v3a6 6 0 01-12 0zM12 17v4"/>', f"{S.MANY}+ connected apps", "Telos works with the tools you already use.", ("Gmail", "Google Calendar", "Slack", "HubSpot", "QuickBooks", "Notion")),
    ('<path d="M13 3L5 13.5h6L10 21l9-11h-6.5z"/>', "Automations", "Regular tasks run on your schedule, or when something happens.", ()),
    ('<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M8.5 12l2.5 2.5 4.5-5"/>', "Your approval first", "Emails and posts wait for your okay before they go out.", ()),
    ('<path d="M4 5h16v11h-9l-4 4v-4H4z"/><path d="M8 9h8M8 12h5"/>', "Chat in the app or in Slack", "Ask for help wherever your team already talks.", ()),
    ('<path d="M12 6c-2-1.6-5-2-9-2v14c4 0 7 .4 9 2 2-1.6 5-2 9-2V4c-4 0-7 .4-9 2zM12 6v14"/>', "A memory of your business", "Share your prices, policies and tone once, and Telos keeps them in mind.", ()),
]
# What grows with the size you pick: a line icon, the limit in plans.ts and what it is.
GROWS = [
    ('<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L21 21"/>', "leadSearches", "lead searches a day"),
    ('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0013 0M12 17.5V21"/>', "meetingNotes", "meetings with notes a month"),
    ('<path d="M4 18l5-6 4 3 7-9M15 6h5v5"/>', "aiQuestions", "questions tracked in tools like ChatGPT"),
]
# What each kind of work covers. The names, drawings and pages come from scripts/agents.
COVERS = {
    "planning": (("A short morning brief", "Answers with your real numbers", "A weekly report on one page"), ("Google Calendar", "Gmail", "QuickBooks")),
    "sales": (("New leads that fit your business", "Follow-ups on open quotes", "Friendly invoice reminders"), ("HubSpot", "Salesforce", "Pipedrive")),
    "support": (("A list of emails to answer", "Replies based on your policies", "Drafts for help desk tickets"), ("Gmail", "Outlook", "Zendesk")),
    "scheduling": (("Open times and invites", "Reminders before each visit", "Notes from recorded Zoom calls"), ("Google Calendar", "Calendly", "Zoom")),
    "email": (("Offers, news and welcome emails", "A test to your own inbox", "Sent from your own address"), ("Gmail", "Outlook")),
    "social": (("A week of posts in your voice", "Posts scheduled for you", "A daily check on your ads"), ("Instagram", "LinkedIn", "Meta Ads")),
    "seo": (("What your customers search for", "Whether AI tools mention you", "What to write next, with a draft"), ("Google", "ChatGPT", "Gemini")),
    "automations": (("Built from a chat, in your words", "Tested before it goes live", "Help when a step needs attention"), ("Google Sheets", "HubSpot", "Slack")),
}

# Example chats: the kind of job, who asks, their picture, what they ask, the apps Telos opens and what comes back.
JOBS = [
    ("Email", "Maya", "av1", "Could you reply to Rosa with two times that work for me?", ("Gmail", "Google Calendar"),
              "<p>You&rsquo;re free Thursday at 10:30 and Friday at 2:00. I&rsquo;ve drafted a reply to Rosa with both times.</p><p>Would you like me to send it?</p>"),
    ("Reports", "Tom", "av3", "Could you summarize how we did this week?", ("HubSpot", "QuickBooks"),
               "<p>You won 4 deals worth $18,200, up from 2 last week. Invoice 1042 is 6 days late, so I&rsquo;ve drafted a friendly reminder.</p><p>Would you like this summary every Friday?</p>"),
    ("Research", "Ben", "av5", "Could you compare our three closest competitors for Monday&rsquo;s meeting?", ("Google Drive", "Notion"),
                 "<p>Your comparison is ready in Notion, with a link to every source. Two of them raised their prices this year, and one offers a free trial.</p>"),
]


def each(key):
    """A limit for every size: "15, 25 or 50"."""
    a, b, c = (num(p[key]) for p in SIZES)
    return f"{a}, {b} or {c}"


FAQS = [
    ("What&rsquo;s a credit?", "Credits are what Telos runs on. Small jobs use a few and big jobs use more. If you&rsquo;re not sure which size to pick, start with the smallest, because you can change it anytime."),
    ("What do I need to start?", f"All you need is your email address. You&rsquo;ll have {DAYS} days and {num(TRIAL['credits'])} credits to try everything. If you add a card early, you still keep your free days."),
    ("What happens after the trial?", "You can choose a plan whenever you&rsquo;re ready, and Telos will carry on from there. Until then it pauses, and your chats, knowledge and settings stay saved. After 30 days we delete the SEO work and the social media posts and channels, so it helps to start before then if you want to keep those."),
    ("What if I run out of credits?", f"Telos pauses until your credits reset. If you can&rsquo;t wait, you can move to a bigger size, or add a one-time pack of {num(SMALL['credits'])} credits for ${SMALL['price']} or {num(BIG['credits'])} for ${BIG['price']} on any paid plan. Nothing is added without your say, so your bill stays predictable."),
    ("Do unused credits roll over?", "Your monthly credits start fresh each month, so leftovers don&rsquo;t carry over. Credits you buy in a pack never expire."),
    ("Is there a charge for each person?", "There isn&rsquo;t. One price covers your whole team, and everyone shares the same credits."),
    ("Are there any other limits?", f"A few, and they grow with your size. With {num(SIZES[0]['credits'])}, {num(SIZES[1]['credits'])} or {num(SIZES[2]['credits'])} credits, you get {each('leadSearches')} lead searches a day, notes for {each('meetingNotes')} meetings, and {each('aiQuestions')} questions that Telos checks daily to see if AI tools mention you. The trial has {TRIAL['leadSearches']} lead searches a day, {TRIAL['meetingNotes']} meetings and {TRIAL['aiQuestions']} questions."),
    ("Can I cancel or change my size?", "Yes, anytime, from Billing in the app. If you cancel, Telos keeps working until the end of the month you paid for. If you change size, we charge or credit the difference right away."),
]

CSS = '''
  .pr-hero { padding: 72px 0 0; text-align: center; }
  .pr-hero h1 { font-family: var(--serif); font-weight: 500; font-size: clamp(40px, 5.4vw, 72px); line-height: 1.05; letter-spacing: -.03em; margin: 0 auto 18px; max-width: 15ch; text-wrap: balance; }
  .pr-hero .lead { margin: 0 auto; max-width: 54ch; }
  .pr-price { display: flex; align-items: baseline; gap: 8px; margin: 18px 0; color: var(--ink-3); font-size: 16px; }
  .pr-price b { font-size: 58px; font-weight: 500; letter-spacing: -.04em; line-height: 1; color: var(--ink); }
  .pr-one { display: grid; grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr); margin-top: 52px; border-radius: 24px; background: var(--white); border: 1.5px solid var(--clay); box-shadow: 0 30px 60px -40px rgba(138,58,28,.55); overflow: hidden; }
  .pr-buy, .pr-in { padding: 40px; }
  .pr-in { position: relative; background: var(--ivory-2); }
  .pr-one h2 { font-size: 21px; font-weight: 600; }
  .pr-buy fieldset { border: 0; padding: 0; margin: 0 0 22px; min-width: 0; }
  .pr-buy legend { margin-bottom: 12px; font-size: 16px; font-weight: 600; }
  .pr-size { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 4px; padding: 5px; border-radius: 999px; background: var(--ivory-2); }
  .pr-size label { position: relative; padding: 11px 6px; border-radius: 999px; text-align: center; font-size: 16px; font-weight: 500; color: var(--ink-3); cursor: pointer; transition: background .25s, color .25s, box-shadow .25s; }
  .pr-size input { position: absolute; inset: 0; opacity: 0; cursor: pointer; }
  .pr-size label:hover { color: var(--ink); }
  .pr-size label:has(:checked) { background: var(--ink); color: var(--white); }
  .pr-size label:has(:focus-visible) { outline: 2px solid var(--clay); outline-offset: 2px; }
  .pr-v { display: none; }
  .pr-one:has(#cr-base:checked) .v-base, .pr-one:has(#cr-pro:checked) .v-pro, .pr-one:has(#cr-max:checked) .v-max { display: block; }
  .pr-v { margin-bottom: 28px; } .pr-v p { color: var(--ink-3); font-size: 15px; }
  .pr-one .btn { width: 100%; justify-content: center; }
  .pr-free { margin-top: 14px; text-align: center; color: var(--ink-3); font-size: 14.5px; }
  @media (prefers-reduced-motion: no-preference) { .pr-v b { animation: pr-in .4s cubic-bezier(.2, 0, 0, 1); } @keyframes pr-in { from { opacity: 0; transform: translateY(10px); } } }
  .pr-note { margin-top: 20px; font-size: 14.5px; color: var(--ink-3); }
  .pr-sec { padding-top: 110px; }
  @media (max-width: 1000px) { .pr-one { grid-template-columns: minmax(0, 1fr); } }
  @media (max-width: 640px) { .pr-buy, .pr-in { padding: 26px 22px; } }
  .pr-hero { text-align: left; padding: 72px 0 96px; background: var(--dots); }
  .pr-hero h1 { font-weight: 300; letter-spacing: -.045em; line-height: 1.04; }
  .pr-hero h1, .pr-hero .lead { margin: 0; max-width: none; }
  .pr-price b { font-weight: 300; }
  .pr-sec { padding-top: 96px; padding-bottom: 96px; }
  @media (max-width: 760px) { .pr-hero { padding: 40px 0 72px; } .pr-sec { padding-top: 72px; padding-bottom: 72px; } }
  .pr-grows { list-style: none; display: grid; gap: 14px; margin-top: 22px; padding-top: 24px; border-top: 1px solid var(--line); font-size: 16px; color: var(--ink-2); }
  .pr-grows li { display: grid; grid-template-columns: 22px minmax(0, 1fr); gap: 12px; align-items: center; }
  .pr-grows svg { width: 22px; height: 22px; fill: none; stroke: var(--clay-hover); stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; }
  .pr-v .pr-grows b { font-weight: 600; animation: none; }
  .pr-buy { display: flex; flex-direction: column; } .pr-buy .btn { margin-top: auto; }
  .pr-list { margin-top: 24px; }
  .pr-list ul { list-style: none; display: grid; gap: 20px; }
  .pr-list li { display: grid; grid-template-columns: 44px minmax(0, 1fr); gap: 16px; }
  .pr-list li > svg { width: 44px; height: 44px; padding: 11px; border-radius: 12px; background: var(--white); box-shadow: var(--ring); fill: none; stroke: var(--clay-hover); stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; }
  .pr-list b { font-size: 16px; font-weight: 600; }
  .pr-list p { margin-top: 2px; color: var(--ink-3); font-size: 15px; line-height: 1.45; }
  .pr-works { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 16px; margin-top: 44px; }
  .pr-work { display: flex; flex-direction: column; padding: 24px; border-radius: 20px; background: var(--white); box-shadow: var(--ring); transition: box-shadow .2s; }
  .pr-work:hover { box-shadow: inset 0 0 0 1.5px var(--clay); }
  .pr-work .pic { width: 76px; height: 76px; }
  .pr-work h3 { margin: 18px 0 14px; font-size: 18px; font-weight: 600; }
  .pr-work ul { list-style: none; display: grid; gap: 9px; margin-bottom: 10px; color: var(--ink-3); font-size: 15px; line-height: 1.4; }
  .pr-work li { display: grid; grid-template-columns: 14px minmax(0, 1fr); gap: 9px; }
  .pr-work li svg { width: 13px; height: 13px; margin-top: 4px; fill: none; stroke: var(--clay-hover); stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
  .pr-work .pr-apps { margin-top: auto; padding-top: 12px; }
  @media (max-width: 1000px) { .pr-works { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
  @media (max-width: 560px) { .pr-works { grid-template-columns: minmax(0, 1fr); } }
  .pr-jobs { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 20px; margin-top: 44px; }
  .pr-job { display: flex; flex-direction: column; padding: 28px; border-radius: 24px; background: var(--ivory-2); }
  .pr-job h3 { margin-bottom: 18px; font-size: 26px; font-weight: 300; letter-spacing: -.03em; }
  .pr-chat { flex: 1; display: grid; align-content: start; gap: 20px; padding: 20px; border-radius: 16px; background: var(--white); box-shadow: var(--ring); }
  .pr-say { display: grid; grid-template-columns: 34px minmax(0, 1fr); gap: 12px; font-size: 16px; line-height: 1.5; color: var(--ink-2); }
  .pr-say > img { width: 34px; height: 34px; border-radius: 50%; object-fit: cover; }
  .pr-say b { display: block; font-size: 15px; font-weight: 600; color: var(--ink); }
  .pr-say p + p { margin-top: 8px; }
  .pr-apps { display: flex; gap: 6px; margin-top: 12px; }
  @media (max-width: 1000px) { .pr-jobs { grid-template-columns: minmax(0, 1fr); } }
  @media (max-width: 760px) { .pr-job { padding: 22px 16px 16px; } }
'''


FINAL = B.final(f"Start with one task and see how Telos fits your team. Your first {DAYS} days are free.")


def apps_row(apps):
    return f'<div class="pr-apps">{"".join(U.logo(a) for a in apps)}</div>' if apps else ""


def work(key, name, slug):
    """One kind of work: its drawing, what it covers and the apps it uses."""
    points, apps = COVERS[key]
    lis = "".join(f"<li>{B.CHECK}<span>{x}</span></li>" for x in points)
    return f'<a class="pr-work rv" href="/ai-employees/{slug}/"><img class="pic" src="/img/menu/job-{key}.svg" alt="" width="76" height="76" loading="lazy"><h3>{name}</h3><ul>{lis}</ul>{apps_row(apps)}</a>'


def buy():
    """The one plan: pick the credits, and the price follows. Radio buttons and CSS only, so it works without scripts."""
    pick = "".join(f'<label><input type="radio" name="credits" id="cr-{p["id"]}"{" checked" if p is BASE else ""}>{num(p["credits"])}</label>' for p in SIZES)
    line = {"base": "Plenty for a small team&rsquo;s everyday work and a few automations.", "pro": "For busy teams with daily reports and automations.", "max": "For larger teams that use Telos throughout the day."}
    grows = lambda p: "".join(f'<li><svg viewBox="0 0 24 24" aria-hidden="true">{art}</svg><span><b>{num(p[key])}</b> {what}</span></li>' for art, key, what in GROWS)
    price = "".join(f'<div class="pr-v v-{p["id"]}"><div class="pr-price"><b>${p["price"]}</b>a month</div><p>{line[p["id"]]}</p><ul class="pr-grows">{grows(p)}</ul></div>' for p in SIZES)
    lis = "".join(f'<li><svg viewBox="0 0 24 24" aria-hidden="true">{art}</svg><div><b>{name}</b><p>{about}</p>{apps_row(apps)}</div></li>' for art, name, about, apps in INCLUDED)
    return f'''<div class="pr-one">
        <div class="pr-buy">
          <fieldset><legend>Choose your monthly credits</legend><div class="pr-size">{pick}</div></fieldset>
          {price}
          <a class="btn btn-dark btn-lg" href="{SIGN_UP}">Try it free for {DAYS} days</a>
          <p class="pr-free">{num(TRIAL["credits"])} credits included. No card needed.</p>
        </div>
        <div class="pr-in"><h2>What&rsquo;s included</h2><div class="pr-list"><ul>{lis}</ul></div></div>
      </div>'''


def say(name, picture, words):
    return f'<div class="pr-say"><img src="/img/{picture}.webp" alt="" width="34" height="34" loading="lazy"><div><b>{name}</b>{words}</div></div>'


def job(kind, who, picture, ask, apps, back):
    """One request and what comes back."""
    return f'<div class="pr-job rv"><h3>{kind}</h3><div class="pr-chat">{say(who, picture, f"<p>{ask}</p>")}{say("Telos", "telos", back + apps_row(apps))}</div></div>'


def page():
    schema = {"@context": "https://schema.org", "@type": "SoftwareApplication", "name": "Morning Telos", "applicationCategory": "BusinessApplication", "operatingSystem": "Web", "url": URL,
              "offers": [{"@type": "Offer", "name": p["name"], "price": str(p["price"]), "priceCurrency": "USD"} for p in (TRIAL, *SIZES)]}
    extra = f'<link rel="canonical" href="{URL}">\n<script type="application/ld+json">{json.dumps(schema)}</script>\n<style>{CSS}\n</style>\n'
    head = re.sub(r"<title>.*?</title>", f"<title>{TITLE}</title>", B.HEAD, count=1)
    head = re.sub(r'<meta name="description" content="[^"]*">', f'<meta name="description" content="{DESC}">', head, count=1)
    sheet = '<link rel="stylesheet" href="/assets/site.css">'
    head = head.replace(sheet, sheet + "\n" + extra, 1)

    return head + f'''<main id="top" class="pr">
  <section class="pr-hero">
    <div class="wrap">
      <div class="split"><h1>Simple pricing for <span class="clay">your whole team.</span></h1>
      <p class="lead">Try Telos free for {DAYS} days. After that, plans start at ${BASE["price"]} a month, and that covers everyone you work with.</p></div>
      {buy()}
      <p class="pr-note">Prices are in US dollars. Would you like some help getting started? <a href="/book/"><u>Book a free 30-minute call</u></a></p>
    </div>
  </section>
  <section class="pr-sec wrap" id="features">
    <div class="split"><h2 class="big">What Telos can do for you</h2>
    <p class="lead">Your plan includes all eight kinds of work, whichever size you choose.</p></div>
    <div class="pr-works">{"".join(work(key, name, slug) for key, name, _, slug, _, _ in WORK)}</div>
  </section>
  <section class="pr-sec wrap" id="credits">
    <div class="split"><h2 class="big">A few examples</h2>
    <p class="lead">Ask in your own words, and Telos will take care of it using the apps you already have.</p></div>
    <div class="pr-jobs">{"".join(job(*j) for j in JOBS)}</div>
    <p class="pr-note">These conversations are examples.</p>
  </section>
{B.faq_block("Questions about pricing", FAQS)}{FINAL}''' + B.FOOTER.replace("</body>", '<script src="/assets/figures.js" defer></script>\n</body>')


if __name__ == "__main__":
    out = B.ROOT / "pricing" / "index.html"
    out.parent.mkdir(exist_ok=True)
    out.write_text(page())
    build_agent.sitemap([URL])
    print("wrote", out.relative_to(B.ROOT.parent))
