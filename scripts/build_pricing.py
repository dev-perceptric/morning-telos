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
from build_menu import TEAM

URL = "https://morningtelos.com/pricing/"
SIGN_UP = "https://chat.morningtelos.com/#signup"
READ = """import * as p from './web/src/lib/plans.ts';
const out = { days: p.TRIAL_DAYS, packs: p.PACK_IDS.map((k) => p.CREDIT_PACKS[k]), plans: {} };
for (const k of ['trial', ...p.PAID_PLANS]) out.plans[k] = { ...p.PLANS[k], credits: p.monthlyCredits(k) };
console.log(JSON.stringify(out));"""
DATA = json.loads(subprocess.run(["node", "--no-warnings", "--input-type=module", "-e", READ], cwd=B.ROOT.parent, check=True, capture_output=True, text=True).stdout)
TRIAL, STARTER, PRO = (DATA["plans"][k] for k in ("trial", "starter", "pro"))
SMALL, BIG = DATA["packs"]
DAYS = DATA["days"]
num = "{:,}".format

TITLE = f"Pricing: Your AI Team From ${STARTER['price']} a Month | Morning Telos"
DESC = f"Try all eight AI teammates free for {DAYS} days, no card needed. Then pick Starter at ${STARTER['price']} a month or Pro at ${PRO['price']}. Cancel anytime."

FAQS = [
    ("What&rsquo;s a credit?", "Credits pay for the thinking your AI team does. A quick question uses a few, and a long job with lots to read uses more. Routines use them too. The menu on each chat shows how many credits that chat has used."),
    ("What happens when my credits run out?", "Your team pauses until your credits reset. If you don&rsquo;t want to wait, you can buy more credits or move up to Pro. We never buy more for you, so there&rsquo;s no surprise bill."),
    ("Do unused credits roll over?", "Your plan&rsquo;s monthly credits start fresh each month, so what&rsquo;s left doesn&rsquo;t carry over. Credits you buy on top never expire, and your team only touches them once the monthly ones are gone."),
    ("Do I pay for each person?", "No. The price covers your whole workspace. Invite the people you work with, and everyone shares the same credits."),
    ("Do I need a card to try it?", f"No. You get {DAYS} days and {num(TRIAL['credits'])} credits with just your email. If you pick a plan during the trial, you still keep your free days, and your card is charged after they end."),
    ("Can I cancel or switch plans?", "Yes, anytime, from Billing in the app. If you cancel, your plan keeps working until the end of the month you paid for. If you switch, we charge or credit the difference right away."),
    ("What happens if I don&rsquo;t pick a plan?", "Your team stops working when the trial ends. Your chats, knowledge and settings stay saved. After 30 days we delete the SEO work and the social media posts and channels, so pick a plan before then if you want to keep those."),
]

CSS = '''
  .pr-hero { padding: 72px 0 0; text-align: center; }
  .pr-hero h1 { font-family: var(--serif); font-weight: 500; font-size: clamp(40px, 5.4vw, 72px); line-height: 1.05; letter-spacing: -.03em; margin: 0 auto 18px; max-width: 15ch; text-wrap: balance; }
  .pr-hero .lead { margin: 0 auto; max-width: 54ch; }
  .pr-team { display: flex; justify-content: center; margin: 0 0 26px; }
  .pr-team a { flex: none; }
  .pr-team img { display: block; max-width: none; width: 52px; height: 52px; border-radius: 50%; object-fit: cover; background: var(--ivory-2); box-shadow: 0 0 0 3px var(--white); margin-left: -9px; transition: transform .3s var(--ease); }
  .pr-team a:hover img { transform: translateY(-6px); }
  .pr-cards { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 18px; margin-top: 52px; text-align: left; align-items: stretch; }
  .pr-card { position: relative; display: flex; flex-direction: column; padding: 28px; border-radius: 24px; background: var(--white); box-shadow: inset 0 0 0 1px var(--line-2); }
  .pr-card.main { box-shadow: inset 0 0 0 2px var(--clay), 0 30px 60px -40px rgba(138,58,28,.55); }
  .pr-tag { position: absolute; top: -14px; left: 28px; padding: 5px 13px; border-radius: 999px; background: var(--clay); color: #2e2926; font-size: 13px; font-weight: 600; }
  .pr-top { display: flex; justify-content: space-between; gap: 12px; }
  .pr-top .fig { width: 118px; flex: none; margin: -8px -8px 0 0; }
  .pr-card h2 { font-size: 21px; font-weight: 600; }
  .pr-card .for { margin-top: 6px; color: var(--ink-3); font-size: 15px; }
  .pr-price { display: flex; align-items: baseline; gap: 8px; margin: 18px 0; color: var(--ink-3); font-size: 16px; }
  .pr-price b { font-size: 58px; font-weight: 500; letter-spacing: -.04em; line-height: 1; color: var(--ink); }
  .pr-credits { padding: 13px 16px; border-radius: 14px; background: var(--ivory-2); font-size: 15.5px; margin-bottom: 14px; }
  .pr-card.main .pr-credits { background: var(--clay-bg); }
  .pr-credits b { font-weight: 600; }
  .pr-card .btn { justify-content: center; }
  .pr-list { list-style: none; display: grid; gap: 11px; margin-top: 22px; padding-top: 22px; border-top: 1px solid var(--line); font-size: 15px; color: var(--ink-2); }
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
  .pr .faq { padding-top: 110px; }
  @media (max-width: 1000px) { .pr-cards { grid-template-columns: minmax(0, 1fr); gap: 30px; max-width: 520px; margin-left: auto; margin-right: auto; } .pr-more { grid-template-columns: minmax(0, 1fr); gap: 20px; } .pr-more .copy { order: -1; padding: 0; } .pr-more > img { max-width: 300px; } .pr-all { grid-template-columns: 1fr 1fr; } }
  @media (max-width: 640px) { .pr-hero { padding-top: 40px; } .pr-team img { width: 42px; height: 42px; } .pr-sec, .pr .faq { padding-top: 76px; } .pr-table { font-size: 14.5px; } .pr-table th, .pr-table td { padding: 13px 6px; } .pr-table tbody th small { font-size: 13px; } .pr-packs { gap: 10px; } .pr-pack { padding: 12px 14px 16px; } .pr-pack b { font-size: 17px; } .pr-all { gap: 26px 20px; } .pr-talk { flex-direction: column; align-items: flex-start; padding: 24px; } }
'''


OLD_LINE = "<p>Tell us where your business is headed and where it is stuck. We'll map your highest-leverage first move.</p>"
assert OLD_LINE in B.FINAL
FINAL = B.FINAL.replace(OLD_LINE, f"<p>Hand over one job today and see what comes back. It&rsquo;s free for {DAYS} days, and you don&rsquo;t need a card.</p>")


def card(p, art, line, credits, cta, points, main=False):
    tag = '<span class="pr-tag">Start here</span>' if main else ""
    per = f"for {DAYS} days" if not p["price"] else "a month"
    lis = "".join(f"<li>{B.CHECK}<span>{x}</span></li>" for x in points)
    return f'''<div class="pr-card{" main" if main else ""}">{tag}
        <div class="pr-top"><div><h2>{p["name"]}</h2><p class="for">{line}</p></div>{U.figure(art)}</div>
        <div class="pr-price"><b>${p["price"]}</b>{per}</div>
        <div class="pr-credits">{credits}</div>
        <a class="btn {"btn-dark" if main else "btn-ghost"} btn-lg" href="{SIGN_UP}">{cta}</a>
        <ul class="pr-list">{lis}</ul>
      </div>'''


def page():
    schema = {"@context": "https://schema.org", "@type": "SoftwareApplication", "name": "Morning Telos", "applicationCategory": "BusinessApplication", "operatingSystem": "Web", "url": URL,
              "offers": [{"@type": "Offer", "name": p["name"], "price": str(p["price"]), "priceCurrency": "USD"} for p in (TRIAL, STARTER, PRO)]}
    fig_css = "\n".join(x for x in U.CSS.split("\n") if x.strip().startswith(".fig"))
    extra = f'<link rel="canonical" href="{URL}">\n<script type="application/ld+json">{json.dumps(schema)}</script>\n<style>{CSS}{fig_css}\n</style>\n'
    head = re.sub(r"<title>.*?</title>", f"<title>{TITLE}</title>", B.HEAD, count=1)
    head = re.sub(r'<meta name="description" content="[^"]*">', f'<meta name="description" content="{DESC}">', head, count=1)
    sheet = '<link rel="stylesheet" href="/assets/site.css">'
    head = head.replace(sheet, sheet + "\n" + extra, 1)

    team = "".join(f'<a href="/ai-employees/{slug}/" title="{name}"><img src="/img/team/{name.split()[0].lower()}-face.webp" alt="{name}" width="52" height="52"></a>' for name, _, slug in TEAM)
    cards = "".join([
        card(TRIAL, "sprout", "Meet the team and try a few jobs.", f"<b>{num(TRIAL['credits'])} credits</b> to try it with", "Start free trial",
             ["All eight AI teammates", "Every app we connect to", "No card and no sales call", "They ask before they send, unless you tell them not to"]),
        card(STARTER, "table", "For owners handing off the daily work.", f"<b>{num(STARTER['credits'])} credits</b> a month", f"Try it free for {DAYS} days",
             ["Everything in the trial, every month", f"{STARTER['meetingNotes']} meetings a month with notes written for you", f"{STARTER['leadSearches']} searches a day for new leads", "Buy more credits when you need them"], True),
        card(PRO, "dominoes", "For busy teams with more to hand off.", f"<b>{num(PRO['credits'])} credits</b> a month", f"Try it free for {DAYS} days",
             ["Everything in Starter", f"{PRO['meetingNotes']} meetings a month with notes written for you", f"{PRO['leadSearches']} searches a day for new leads", f"{PRO['aiQuestions']} questions checked daily in AI search tools"]),
    ])
    packs = "".join(f'<div class="pr-pack"><svg class="fig" data-level="coins" data-value="{level}" viewBox="46 37 308 246" aria-hidden="true" focusable="false"></svg><b>{num(k["credits"])} credits</b><span>${k["price"]}, one time</span></div>' for k, level in ((SMALL, .25), (BIG, .95)))
    rows = "".join(f'<tr><th scope="row">{name}<small>{note}</small></th>' + "".join(f"<td>{num(p[key])}</td>" for p in (TRIAL, STARTER, PRO)) + "</tr>" for name, note, key in [
        ("AI credits", "Each month. The trial&rsquo;s last the whole trial.", "credits"),
        ("Lead searches a day", "Midas finds up to 25 people each time.", "leadSearches"),
        ("Meetings with notes", "Each month, written up with the next steps.", "meetingNotes"),
        ("AI search questions", "Theseus checks daily if AI tools mention you.", "aiQuestions"),
    ])
    both = "".join(f"<div>{U.figure(art)}<h3>{t}</h3><p>{d}</p></div>" for art, t, d in [
        ("bubbles", "All eight teammates", "Sales, support, email, social, SEO and more, on every plan."),
        ("plug", "Your apps", "Connect Gmail, Slack, HubSpot, QuickBooks and the others at no extra cost."),
        ("clock", "Routines", "Jobs that run by themselves every day or every week."),
        ("stamp", "Your OK first", "They draft and you approve. Turn on autopilot when you trust them."),
        ("mailbox", "Slack", "Message your team where you already talk."),
        ("book", "One shared memory", "Teach them your business once, and all eight know it."),
    ])
    return head + f'''<main id="top" class="pr">
  <section class="pr-hero">
    <div class="wrap">
      <div class="pr-team">{team}</div>
      <h1>The whole team, for <span class="clay">${STARTER["price"]} a month.</span></h1>
      <p class="lead">One price covers all eight AI teammates and everyone at your business. Try them free for {DAYS} days first.</p>
      <div class="pr-cards">{cards}</div>
      <p class="pr-note">Prices are in US dollars. Cancel anytime. Already have an account? <a href="https://chat.morningtelos.com/billing"><u>Pick a plan in Billing</u></a></p>
    </div>
  </section>
  <section class="pr-sec wrap">
    <div class="pr-more">
      <img src="/img/team/midas-scales.webp" alt="Midas the Merchant holding a small pair of scales" width="900" height="991" loading="lazy">
      <div class="copy">
        <h2 class="big">Busy month? Add credits.</h2>
        <p class="lead">Buy a pack when a big job comes up. These credits never expire, and your team uses your monthly ones first. You&rsquo;ll need Starter or Pro to buy them.</p>
        <div class="pr-packs">{packs}</div>
      </div>
    </div>
  </section>
  <section class="pr-sec wrap">
    <h2 class="big">What changes between plans</h2>
    <table class="pr-table"><thead><tr><th scope="col">Plan</th><th scope="col">Trial</th><th scope="col">Starter</th><th scope="col">Pro</th></tr></thead><tbody>{rows}</tbody></table>
  </section>
  <section class="pr-sec wrap">
    <h2 class="big">What every plan gets</h2>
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
