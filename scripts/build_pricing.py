#!/usr/bin/env python3
"""Builds the pricing page, site/pricing/. Every price and limit is read from web/src/lib/plans.ts, the file Stripe's
prices are made from, so the page can't promise a price we don't charge. Run it after changing a plan.
Usage: python3 scripts/build_pricing.py"""
import json
import re
import subprocess

import build_agent
import build_service as B
import build_use_case as U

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

# What a job uses, in credits: its name, the fewest and the most, then who asks, their picture, what they ask, the apps
# Telos opens and what comes back. Estimates: job sizes priced with the app's own meter (web/src/lib/meter.ts) on the
# default model. Check them against real chats ("Credits used" in a chat's menu) and change them here.
JOBS = {
    "email": ("Quick jobs", 10, 30, "Maya", "av1", "Can you reply to Rosa with two times that work?", ("Gmail", "Google Calendar"),
              "<p>You&rsquo;re free Thursday at 10:30 and Friday at 2:00. I wrote Rosa a short reply with both.</p><p>Want me to send it?</p>"),
    "report": ("Reports", 40, 60, "Tom", "av3", "How did we do this week?", ("HubSpot", "QuickBooks"),
               "<p>You won 4 deals worth $18,200, up from 2 last week. Invoice 1042 is 6 days late, so I drafted a reminder.</p><p>Shall I do this every Friday?</p>"),
    "research": ("Research", 80, 100, "Ben", "av5", "Compare our three closest competitors before Monday&rsquo;s meeting.", ("Google Drive", "Notion"),
                 "<p>Done. Two of them raised their prices this year, and only one offers a free trial. The full comparison is in Notion, with a link to every source.</p>"),
}


def covers(plan, most):
    """How many of a job a plan's credits cover when each one uses the most, rounded down so we never promise more."""
    n = plan["credits"] // most
    return num(n if n < 50 else n // 10 * 10)


_, _, EMAIL, *_ = JOBS["email"]
_, _, REPORT, *_ = JOBS["report"]
_, _, RESEARCH, *_ = JOBS["research"]


def each(key):
    """A limit for every size: "15, 25 or 50"."""
    a, b, c = (num(p[key]) for p in SIZES)
    return f"{a}, {b} or {c}"


FAQS = [
    (f"What can I do with {num(BASE['credits'])} credits?", f"Plenty for a small team. If you used them all on one kind of job, you&rsquo;d get about {covers(BASE, EMAIL)} email drafts, {covers(BASE, REPORT)} weekly reports or {covers(BASE, RESEARCH)} long research jobs. Most teams do a mix."),
    ("What do I need to start?", f"Just your email address. You get {DAYS} days and {num(TRIAL['credits'])} credits to try everything. If you add a card early, you still keep your free days."),
    ("What happens after the trial?", "Pick your credits and Telos keeps going. Until you do, it pauses, and your chats, knowledge and settings stay saved. After 30 days we delete the SEO work and the social media posts and channels, so it helps to start before then if you want to keep those."),
    ("What if I run out of credits?", "Telos pauses until your credits reset. If you can&rsquo;t wait, you can add a pack or move to a bigger size on any paid plan. We never do that for you."),
    ("Do unused credits roll over?", "Your monthly credits start fresh each month, so leftovers don&rsquo;t carry over. Credits you buy in a pack never expire."),
    ("Do I pay for each person?", "No. One price covers your whole team, and everyone shares the same credits."),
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
  .pr-in .fig { position: absolute; top: 22px; right: 26px; width: 128px; }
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
  .pr-v p { color: var(--ink-3); font-size: 15px; min-height: 3em; }
  .pr-one .btn { width: 100%; justify-content: center; margin-top: 22px; }
  .pr-free { margin-top: 14px; text-align: center; color: var(--ink-3); font-size: 14.5px; }
  @media (prefers-reduced-motion: no-preference) { .pr-v b { animation: pr-in .4s cubic-bezier(.2, 0, 0, 1); } @keyframes pr-in { from { opacity: 0; transform: translateY(10px); } } }
  .pr-list ul { list-style: none; display: grid; gap: 14px; } 
  .pr-list { margin-top: 22px; font-size: 16px; color: var(--ink-2); }
  .pr-list li { display: grid; grid-template-columns: 18px 1fr; gap: 10px; }
  .pr-list svg { width: 16px; height: 16px; margin-top: 4px; fill: none; stroke: var(--clay-hover); stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
  .pr-note { margin-top: 20px; font-size: 14.5px; color: var(--ink-3); }
  .pr-sec { padding-top: 110px; }
  @media (max-width: 1000px) { .pr-one { grid-template-columns: minmax(0, 1fr); } }
  @media (max-width: 640px) { .pr-buy, .pr-in { padding: 26px 22px; } .pr-in .fig { width: 92px; top: 14px; right: 12px; } }
  .pr-hero { text-align: left; padding: 72px 0 96px; background: var(--dots); }
  .pr-hero h1 { font-weight: 300; letter-spacing: -.045em; line-height: 1.04; }
  .pr-hero h1, .pr-hero .lead { margin: 0; max-width: none; }
  .pr-price b { font-weight: 300; }
  .pr-sec { padding-top: 96px; padding-bottom: 96px; }
  @media (max-width: 760px) { .pr-hero { padding: 40px 0 72px; } .pr-sec { padding-top: 72px; padding-bottom: 72px; } }
  .pr-jobs { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 20px; margin-top: 44px; }
  .pr-job { display: flex; flex-direction: column; padding: 28px; border-radius: 24px; background: var(--ivory-2); }
  .pr-job h3 { font-size: 16px; font-weight: 500; color: var(--orange-ink); }
  .pr-job > b { margin: 4px 0 24px; font-size: 30px; font-weight: 300; letter-spacing: -.03em; line-height: 1.2; }
  .pr-chat { flex: 1; display: grid; align-content: start; gap: 20px; padding: 20px; border-radius: 16px; background: var(--white); box-shadow: var(--ring); }
  .pr-say { display: grid; grid-template-columns: 34px minmax(0, 1fr); gap: 12px; font-size: 16px; line-height: 1.5; color: var(--ink-2); }
  .pr-say > img { width: 34px; height: 34px; border-radius: 50%; object-fit: cover; }
  .pr-say b { display: block; font-size: 15px; font-weight: 600; color: var(--ink); }
  .pr-say p + p { margin-top: 8px; }
  .pr-apps { display: flex; gap: 6px; margin-top: 12px; }
  .pr-how { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 40px; margin-top: 38px; }
  .pr-how .fig { max-width: 150px; margin-bottom: 14px; }
  .pr-how h3 { font-size: 20px; font-weight: 600; }
  .pr-how p { margin-top: 6px; color: var(--ink-3); }
  @media (max-width: 1000px) { .pr-jobs { grid-template-columns: minmax(0, 1fr); } }
  @media (max-width: 760px) { .pr-how { grid-template-columns: minmax(0, 1fr); gap: 30px; } .pr-how .fig { max-width: 120px; } .pr-job { padding: 22px 16px 16px; } }
'''


FINAL = B.final(f"Hand over one job today and see what comes back. It&rsquo;s free for {DAYS} days.")


def buy():
    """The one plan: pick the credits, and the price follows. Radio buttons and CSS only, so it works without scripts."""
    pick = "".join(f'<label><input type="radio" name="credits" id="cr-{p["id"]}"{" checked" if p is BASE else ""}>{num(p["credits"])}</label>' for p in SIZES)
    line = {"base": "Plenty for a small team&rsquo;s everyday work and a few automations.", "pro": "For busy teams with daily reports and automations.", "max": "For whole companies that hand off a lot."}
    price = "".join(f'<div class="pr-v v-{p["id"]}"><div class="pr-price"><b>${p["price"]}</b>a month</div><p>{line[p["id"]]}</p></div>' for p in SIZES)
    points = ["Every feature, nothing held back", "Your whole team, at no extra cost", "650+ apps, like Gmail, Slack and HubSpot", "Automations that run on a schedule", "You approve what goes out", "Cancel anytime"]
    lis = "".join(f"<li>{B.CHECK}<span>{x}</span></li>" for x in points)
    return f'''<div class="pr-one">
        <div class="pr-buy">
          <fieldset><legend>How many credits a month?</legend><div class="pr-size">{pick}</div></fieldset>
          {price}
          <a class="btn btn-dark btn-lg" href="{SIGN_UP}">Try it free for {DAYS} days</a>
          <p class="pr-free">{num(TRIAL["credits"])} credits included. No card needed.</p>
        </div>
        <div class="pr-in"><h2>What you get</h2>{U.figure("table")}<div class="pr-list"><ul>{lis}</ul></div></div>
      </div>'''


def say(name, picture, words):
    return f'<div class="pr-say"><img src="/img/{picture}.webp" alt="" width="34" height="34" loading="lazy"><div><b>{name}</b>{words}</div></div>'


def job(kind, low, high, who, picture, ask, apps, back):
    """One request and what comes back, with what it costs."""
    used = f'<div class="pr-apps">{"".join(U.logo(a) for a in apps)}</div>'
    return f'<div class="pr-job rv"><h3>{kind}</h3><b>{low} to {high} credits</b><div class="pr-chat">{say(who, picture, f"<p>{ask}</p>")}{say("Telos", "telos", back + used)}</div></div>'


def page():
    schema = {"@context": "https://schema.org", "@type": "SoftwareApplication", "name": "Morning Telos", "applicationCategory": "BusinessApplication", "operatingSystem": "Web", "url": URL,
              "offers": [{"@type": "Offer", "name": p["name"], "price": str(p["price"]), "priceCurrency": "USD"} for p in (TRIAL, *SIZES)]}
    extra = f'<link rel="canonical" href="{URL}">\n<script type="application/ld+json">{json.dumps(schema)}</script>\n<style>{CSS}\n</style>\n'
    head = re.sub(r"<title>.*?</title>", f"<title>{TITLE}</title>", B.HEAD, count=1)
    head = re.sub(r'<meta name="description" content="[^"]*">', f'<meta name="description" content="{DESC}">', head, count=1)
    sheet = '<link rel="stylesheet" href="/assets/site.css">'
    head = head.replace(sheet, sheet + "\n" + extra, 1)

    coins = '<svg class="fig" data-level="coins" data-value=".6" viewBox="46 37 308 246" aria-hidden="true" focusable="false"></svg>'
    how = "".join(f"<div>{art}<h3>{t}</h3><p>{d}</p></div>" for art, t, d in [
        (U.figure("bubbles"), "Everyone shares", "Invite your whole team. You all use the same credits, and nobody costs extra."),
        (U.figure("stamp"), "No surprise bills", "If your credits run out, Telos pauses until they reset. You decide if you want more."),
        (coins, "More when you need it", f"Add {num(SMALL['credits'])} credits for ${SMALL['price']}, or {num(BIG['credits'])} for ${BIG['price']}. They never expire."),
    ])
    return head + f'''<main id="top" class="pr">
  <section class="pr-hero">
    <div class="wrap">
      <div class="split"><h1>Put Telos to work, <span class="clay">free for {DAYS} days.</span></h1>
      <p class="lead">After that, it&rsquo;s ${BASE["price"]} a month for your whole team. Every feature is included, so all you pick is how much work you want done.</p></div>
      {buy()}
      <p class="pr-note">Prices are in US dollars. Would you like a hand getting started? <a href="/book/"><u>Book a free 30-minute call</u></a></p>
    </div>
  </section>
  <section class="pr-sec wrap" id="credits">
    <div class="split"><h2 class="big">Ask for it. Get it back done.</h2>
    <p class="lead">Credits pay for the work Telos does, so a quick reply costs a little and a big job costs more.</p></div>
    <div class="pr-jobs">{"".join(job(*j) for j in JOBS.values())}</div>
    <p class="pr-note">These are example chats, and the credits are estimates. Each chat&rsquo;s menu shows what it really used. If you choose the Opus model, expect about twice as many.</p>
  </section>
  <section class="pr-sec wrap" id="how">
    <h2 class="big">How credits work</h2>
    <div class="pr-how">{how}</div>
  </section>
{B.faq_block("Questions about pricing", FAQS)}{FINAL}''' + B.FOOTER.replace("</body>", '<script src="/assets/figures.js" defer></script>\n</body>')


if __name__ == "__main__":
    out = B.ROOT / "pricing" / "index.html"
    out.parent.mkdir(exist_ok=True)
    out.write_text(page())
    build_agent.sitemap([URL])
    print("wrote", out.relative_to(B.ROOT.parent))
