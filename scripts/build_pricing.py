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

# What a job uses, in credits. Estimates: job sizes priced with the app's own meter (web/src/lib/meter.ts) on the default
# model. Check them against real chats ("Credits used" in a chat's menu) and change them here.
JOBS = [
    ("A quick question", "&ldquo;Turn these notes into three bullet points.&rdquo;", (), 1, 15),
    ("Look something up", "&ldquo;Which deals went quiet this week?&rdquo;", ("HubSpot", "Slack"), 10, 25),
    ("Draft an email", "&ldquo;Reply to Rosa with two times that work.&rdquo;", ("Gmail", "Google Calendar"), 10, 30),
    ("Write a weekly report", "&ldquo;Sum up sales, invoices and what&rsquo;s late.&rdquo;", ("HubSpot", "QuickBooks", "Google Sheets"), 40, 60),
    ("A long research job", "&ldquo;Compare our five closest competitors.&rdquo;", ("Google Drive", "Notion"), 80, 100),
]


def covers(plan, most):
    """How many of a job a plan's credits cover when each one uses the most, rounded down so we never promise more."""
    n = plan["credits"] // most
    return num(n if n < 50 else n // 10 * 10)


FAQS = [
    ("What&rsquo;s a credit?", "Credits pay for the thinking Telos does. A quick question uses a few, and a long job with lots to read uses more. Automations use them too. The menu on each chat shows how many credits that chat has used."),
    ("What happens when my credits run out?", "Telos pauses until your credits reset. You can also buy more credits or pick a bigger monthly size right away. That&rsquo;s always your choice, so your bill stays what you expect."),
    ("Do unused credits roll over?", "Your plan&rsquo;s monthly credits start fresh each month, and any left over end with the month. Credits you buy on top are yours to keep, and Telos only touches them once the monthly ones are gone."),
    ("Does the price cover my whole team?", "Yes, it covers your whole workspace. Invite the people you work with, and everyone shares the same credits."),
    ("What do I need to try it?", f"Just your email. You get {DAYS} days and {num(TRIAL['credits'])} credits, and you can add a card later. If you add a card during the trial, you still keep your free days, and your card is charged after they end."),
    ("Can I cancel or change my credits?", "Yes, anytime, from Billing in the app. If you cancel, Telos keeps working until the end of the month you paid for. If you pick a different size, we charge or credit the difference right away."),
    ("What happens after the trial?", "Pick your credits and Telos keeps going. Until you do, it pauses when the trial ends. Your chats, knowledge and settings stay saved. After 30 days we delete the SEO work and the social media posts and channels, so it helps to start the plan before then if you want to keep those."),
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
  .pr-more { display: grid; grid-template-columns: minmax(0, .8fr) minmax(0, 1.2fr); gap: 56px; align-items: end; }
  .pr-more > img { display: block; width: 100%; max-width: 400px; height: auto; margin: 0 auto; }
  .pr-more .copy { align-self: center; padding-bottom: 40px; }
  .pr-more .lead { margin: 16px 0 28px; }
  .pr-packs { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
  .pr-pack { padding: 18px 22px 22px; border-radius: 20px; background: var(--ivory-2); --surface: var(--white); }
  .pr-pack .fig { max-width: 200px; margin: 0 auto 6px; }
  .pr-pack b { display: block; font-size: 20px; font-weight: 600; }
  .pr-pack span { color: var(--ink-3); font-size: 15.5px; }
  .pr-table { width: 100%; margin-top: 34px; border-collapse: collapse; font-size: 16px; }
  .pr-table th, .pr-table td { padding: 17px 14px; border-bottom: 1px solid var(--line); text-align: left; font-weight: 400; vertical-align: top; }
  .pr-table thead th { font-weight: 600; }
  .pr-table tbody th small { display: block; margin-top: 3px; font-size: 14px; color: var(--ink-3); }
  .pr-table td { width: 19%; font-weight: 500; }
  .pr-all { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 34px 40px; margin-top: 38px; }
  .pr-all .fig { max-width: 130px; margin-bottom: 10px; }
  .pr-all h3 { font-size: 18px; font-weight: 600; }
  .pr-all p { margin-top: 5px; color: var(--ink-3); }
  .pr-talk { display: flex; justify-content: space-between; align-items: center; gap: 30px; padding: 30px 34px; border-radius: 24px; background: var(--ivory-2); }
  .pr-talk h2 { font-size: 24px; font-weight: 600; letter-spacing: -.01em; }
  .pr-talk p { margin-top: 5px; color: var(--ink-3); }
  .pr-talk .btn { flex: none; }
  #credits .lead { margin-top: 16px; }
  .pr-jobs { list-style: none; margin-top: 38px; border-top: 1px solid var(--line); }
  .pr-jobs li { display: grid; grid-template-columns: minmax(0, 1.5fr) minmax(0, 1.1fr) 84px 84px 84px; gap: 28px; align-items: center; padding: 20px 0; border-bottom: 1px solid var(--line); }
  .pr-jobs h3 { display: flex; align-items: center; gap: 10px; font-size: 18px; font-weight: 600; }
  .pr-jobs h3 span { display: inline-flex; gap: 5px; }
  .pr-jobs p { margin-top: 4px; color: var(--ink-3); font-size: 15px; }
  .pr-use b { font-weight: 500; font-size: 16px; }
  .pr-use i { display: block; height: 8px; margin-top: 8px; border-radius: 99px; background: linear-gradient(90deg, var(--clay) var(--n), var(--ivory-2) 0); clip-path: inset(0 round 99px); }
  .pr-n { color: var(--ink-3); font-size: 14px; }
  .pr-n b { display: block; font-size: 26px; font-weight: 300; letter-spacing: -.03em; color: var(--ink); }
  @media (prefers-reduced-motion: no-preference) and (scripting: enabled) { .pr-jobs li:not(.in) .pr-use i { clip-path: inset(0 100% 0 0 round 99px); } .pr-use i { transition: clip-path 1.1s cubic-bezier(.2, 0, 0, 1) .15s; } }
  @media (max-width: 760px) { .pr-jobs li { grid-template-columns: repeat(3, 1fr); gap: 14px 20px; } .pr-jobs .job, .pr-use { grid-column: 1 / -1; } }
  @media (max-width: 1000px) { .pr-one { grid-template-columns: minmax(0, 1fr); } .pr-more { grid-template-columns: minmax(0, 1fr); gap: 20px; } .pr-more .copy { order: -1; padding: 0; } .pr-more > img { max-width: 300px; } .pr-all { grid-template-columns: 1fr 1fr; } }
  @media (max-width: 640px) { .pr-buy, .pr-in { padding: 26px 22px; } .pr-in .fig { width: 92px; top: 14px; right: 12px; } .pr-hero { padding-top: 40px; } .pr-sec { padding-top: 76px; } .pr-table { font-size: 14.5px; } .pr-table th, .pr-table td { padding: 13px 6px; } .pr-table tbody th small { font-size: 13px; } .pr-packs { gap: 10px; } .pr-pack { padding: 12px 14px 16px; } .pr-pack b { font-size: 17px; } .pr-all { gap: 26px 20px; } .pr-talk { flex-direction: column; align-items: flex-start; padding: 24px; } }
  .pr-hero { text-align: left; padding: 72px 0 96px; background: var(--dots); }
  .pr-hero h1 { font-weight: 300; letter-spacing: -.045em; line-height: 1.04; }
  .pr-hero h1, .pr-hero .lead { margin: 0; max-width: none; }
  .pr-price b { font-weight: 300; }
  .pr-sec { padding-top: 96px; padding-bottom: 96px; }
  .pr-more { align-items: center; } .pr-more .copy { padding: 0; }
  .pr-pack { background: var(--white); box-shadow: var(--ring); }
  @media (max-width: 760px) { .pr-hero { padding: 40px 0 72px; } .pr-sec { padding-top: 72px; padding-bottom: 72px; } }
'''


FINAL = B.final(f"Hand over one job today and see what comes back. It&rsquo;s free for {DAYS} days, and all you need is an email address.")


def buy():
    """The one plan: pick the credits, and the price follows. Radio buttons and CSS only, so it works without scripts."""
    pick = "".join(f'<label><input type="radio" name="credits" id="cr-{p["id"]}"{" checked" if p is BASE else ""}>{num(p["credits"])}</label>' for p in SIZES)
    line = {"base": "Plenty for a small team&rsquo;s everyday work and a few automations.", "pro": "For busy teams with daily reports and automations.", "max": "For whole companies that hand off a lot."}
    price = "".join(f'<div class="pr-v v-{p["id"]}"><div class="pr-price"><b>${p["price"]}</b>a month</div><p>{line[p["id"]]}</p></div>' for p in SIZES)
    points = ["Every feature, from day one", "650+ apps, with Gmail, Slack and HubSpot", "Your whole team, sharing one balance", "Fresh credits every month", f"Top-ups from ${SMALL['price']} that never expire", "Change size or cancel anytime"]
    lis = "".join(f"<li>{B.CHECK}<span>{x}</span></li>" for x in points)
    return f'''<div class="pr-one">
        <div class="pr-buy">
          <fieldset><legend>How many credits a month?</legend><div class="pr-size">{pick}</div></fieldset>
          {price}
          <a class="btn btn-dark btn-lg" href="{SIGN_UP}">Try it free for {DAYS} days</a>
          <p class="pr-free">Includes {num(TRIAL["credits"])} credits. All you need is an email address.</p>
        </div>
        <div class="pr-in"><h2>What you get</h2>{U.figure("table")}<div class="pr-list"><ul>{lis}</ul></div></div>
      </div>'''


def page():
    schema = {"@context": "https://schema.org", "@type": "SoftwareApplication", "name": "Morning Telos", "applicationCategory": "BusinessApplication", "operatingSystem": "Web", "url": URL,
              "offers": [{"@type": "Offer", "name": p["name"], "price": str(p["price"]), "priceCurrency": "USD"} for p in (TRIAL, *SIZES)]}
    extra = f'<link rel="canonical" href="{URL}">\n<script type="application/ld+json">{json.dumps(schema)}</script>\n<style>{CSS}\n</style>\n'
    head = re.sub(r"<title>.*?</title>", f"<title>{TITLE}</title>", B.HEAD, count=1)
    head = re.sub(r'<meta name="description" content="[^"]*">', f'<meta name="description" content="{DESC}">', head, count=1)
    sheet = '<link rel="stylesheet" href="/assets/site.css">'
    head = head.replace(sheet, sheet + "\n" + extra, 1)

    packs = "".join(f'<div class="pr-pack"><svg class="fig" data-level="coins" data-value="{level}" viewBox="46 37 308 246" aria-hidden="true" focusable="false"></svg><b>{num(k["credits"])} credits</b><span>${k["price"]}, one time</span></div>' for k, level in ((SMALL, .25), (BIG, .95)))
    top = max(j[4] for j in JOBS)
    jobs = "".join(f'''<li class="rv"><div class="job"><h3>{name}{"<span>" + "".join(U.logo(a) for a in apps) + "</span>" if apps else ""}</h3><p>{ask}</p></div>
        <div class="pr-use"><b>About {low} to {high} credits</b><i style="--n:{high * 100 // top}%"></i></div>
        {"".join(f'<div class="pr-n"><b>{covers(p, high)}</b>with {num(p["credits"])}</div>' for p in SIZES)}</li>''' for name, ask, apps, low, high in JOBS)
    rows = "".join(f'<tr><th scope="row">{name}<small>{note}</small></th>' + "".join(f"<td>{num(p[key])}</td>" for p in (TRIAL, *SIZES)) + "</tr>" for name, note, key in [
        ("AI credits", "The trial&rsquo;s last the whole trial.", "credits"),
        ("Lead searches a day", "Telos finds up to 25 people each time.", "leadSearches"),
        ("Meetings with notes", "Written up for you, with the next steps.", "meetingNotes"),
        ("AI search questions", "Telos checks daily if AI tools mention you.", "aiQuestions"),
    ])
    both = "".join(f"<div>{U.figure(art)}<h3>{t}</h3><p>{d}</p></div>" for art, t, d in [
        ("bubbles", "Every team", "Sales, marketing, support, finance and operations."),
        ("plug", "Your apps", "Connect Gmail, Slack, HubSpot, QuickBooks and the others at no extra cost."),
        ("dominoes", "Automations", "Jobs that run by themselves, on a schedule or when something happens."),
        ("stamp", "Your approval first", "Telos drafts and you approve. Turn on autopilot if you come to trust it."),
        ("mailbox", "Slack", "Message Telos where you already talk."),
        ("book", "A good memory", "Teach Telos your business once, and it remembers in every chat."),
    ])
    return head + f'''<main id="top" class="pr">
  <section class="pr-hero">
    <div class="wrap">
      <div class="split"><h1>One assistant for your whole company, <span class="clay">${BASE["price"]} a month.</span></h1>
      <p class="lead">Every feature and your whole team are included. You only choose how many credits you want, the fuel Telos works on.</p></div>
      {buy()}
      <p class="pr-note">Prices are in US dollars. Cancel anytime. Already have an account? <a href="https://chat.morningtelos.com/billing"><u>Pick your credits in Billing</u></a></p>
    </div>
  </section>
  <section class="pr-sec wrap" id="credits">
    <h2 class="big">What credits get you</h2>
    <p class="lead">Bigger jobs use more credits. Here&rsquo;s about how many of each one a month covers, if you used all your credits on that job.</p>
    <ul class="pr-jobs">{jobs}</ul>
    <p class="pr-note">These are estimates, and your own jobs may use more or less. The first message in a chat uses a little extra, and choosing the Opus model uses about twice as many. You can see what each chat used in its menu.</p>
  </section>
  <section class="pr-sec wrap">
    <div class="pr-more">
      <div class="copy">
        <h2 class="big">Busy month? Add credits.</h2>
        <p class="lead">Buy a pack when a big job comes up. These credits are yours to keep, and Telos uses your monthly ones first. They&rsquo;re there for you once your trial turns into a paid plan. If you need more every month, a bigger size costs less per credit.</p>
      </div>
      <div class="pr-packs">{packs}</div>
    </div>
  </section>
  <section class="pr-sec wrap" id="limits">
    <h2 class="big">Credits and limits</h2>
    <table class="pr-table"><thead><tr><th scope="col">Price a month</th><th scope="col">Trial</th>{"".join(f'<th scope="col">${p["price"]}</th>' for p in SIZES)}</tr></thead><tbody>{rows}</tbody></table>
  </section>
  <section class="pr-sec wrap">
    <h2 class="big">Everything that&rsquo;s included</h2>
    <div class="pr-all">{both}</div>
  </section>
  <section class="pr-sec wrap">
    <div class="pr-talk"><div><h2>Want a hand getting started?</h2><p>Book a free 30-minute call and we&rsquo;ll work out what to hand off first.</p></div><a class="btn btn-dark btn-lg" href="/book/">Book a free call</a></div>
  </section>
{B.faq_block("Questions about pricing", FAQS)}{FINAL}''' + B.FOOTER.replace("</body>", '<script src="/assets/figures.js" defer></script>\n</body>')


if __name__ == "__main__":
    out = B.ROOT / "pricing" / "index.html"
    out.parent.mkdir(exist_ok=True)
    out.write_text(page())
    build_agent.sitemap([URL])
    print("wrote", out.relative_to(B.ROOT.parent))
