#!/usr/bin/env python3
"""Builds the solution pages (site/solutions/: teams, industries, company sizes and the page that lists them) and the
integration pages (site/integrations/). The words are in scripts/pages/. build_solution.py builds the local business
guides, which share the same address. Usage: python3 scripts/build_solutions.py"""
import html
import re
import sys
import pathlib

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import build_service as B  # noqa: E402
import build_use_case as U  # noqa: E402
from build_agent import sitemap  # noqa: E402
from pages.icons import icon  # noqa: E402
from pages.integrations import APPS, AUTOMATED, GROUPS  # noqa: E402
from pages.solutions import INDUSTRIES, SECURITY, SIZES, TEAMS  # noqa: E402

SIGN_UP = "https://chat.morningtelos.com/#signup"
esc = lambda s: html.escape(s, quote=False).replace("'", "&rsquo;")
LOCAL = [
    ("clinics", "Dental & medical clinics", "Your front desk, with backup"), ("home-services", "Home services", "Every lead answered while you work"),
    ("real-estate", "Real estate", "Every buyer hears back fast"), ("law-firms", "Law firms", "More consultations, more billable time"),
    ("accounting", "Accounting firms", "Documents in on time"), ("insurance", "Insurance agencies", "Quotes out fast, renewals on time"),
    ("fitness", "Fitness studios & gyms", "More members, more time to coach"),
]
LOGO = {**U.LOGO, **U.SEEN, **{n: f for n, f, _ in AUTOMATED}}
BY_APP = {a["name"]: a for a in APPS}
assert set(BY_APP) == set(U.LOGO), "every app people can connect has an integration page"
assert all(a["group"] in GROUPS for a in APPS)
FACES = {"Maya": 1, "Tom": 2, "Leo": 3, "Grace": 4, "Sam": 5, "Nina": 6}
TICK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>'
CURSOR = '<svg class="cur" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3l14 8-6 1.5L10 19z"/></svg>'
OK = ("Do we approve what it does?", "Yes. Telos drafts the work and asks for an OK before it sends or changes anything. When you trust a job, you can switch it to autopilot.")
CSS = '<link rel="stylesheet" href="/assets/home.css">\n<link rel="stylesheet" href="/assets/solutions.css">\n'
SCRIPTS = '  <script src="/assets/figures.js" defer></script>\n  <script src="/assets/home.js" defer></script>\n'


def slug_of(name):
    return U.address(name)


def logo(name, size=26):
    if not name:
        return f'<span class="so-dot" style="width:{size}px;height:{size}px" aria-hidden="true"></span>'
    return f'<img class="app-logo" src="/img/apps/{LOGO[name]}.svg" alt="" width="{size}" height="{size}" loading="lazy">'


def ctas(second=("Book a demo", "/book/")):
    return f'<div class="hero-ctas"><a class="btn btn-dark btn-lg" href="{SIGN_UP}">Start free</a><a class="btn btn-ghost btn-lg" href="{second[1]}">{second[0]}</a></div>'


def head(title, desc, path, trail, faqs=()):
    crumb, schema = U.crumbs(trail)
    h = U.head_for(title, desc, path, [schema] + ([U.faq_schema(faqs)] if faqs else [])).replace(f"<style>{U.CSS}</style>\n", CSS)
    return h, crumb


def board(hero):
    """The window beside a page's headline: one number and four pieces of work."""
    label, big, sub, rows = hero
    li = "".join(f'<li>{logo(a)}<span><b>{esc(t)}</b><small>{esc(n)}</small></span><em class="so-tag{" warm" if g == "Needs your OK" else ""}">{esc(g)}</em></li>' for a, t, n, g in rows)
    return f'''<div class="board" role="img" aria-label="Sample: {esc(label)}"><p class="board-h"><img class="face" src="/img/telos.webp" alt="" width="30" height="30"><b>{esc(label)}</b><small>Sample</small></p>
        <p class="board-n"><strong>{esc(big)}</strong><span>{esc(sub)}</span></p><ul>{li}</ul></div>'''


def chat(channel, who, ask, answer, rows, button):
    """A question and Telos's answer. A chat that ends in a button is drawn as Telos's own app, the rest as Slack."""
    top = f'<img class="face" src="/img/telos.webp" alt="" width="24" height="24" loading="lazy"><b>Telos</b>' if button else f'{logo("Slack", 20)}<b># {esc(channel)}</b>'
    li = "".join(f'<li data-at="{1500 + i * 350}">{logo(a, 24)}<span><b>{esc(t)}</b><small>{esc(n)}</small></span><em class="so-tag">{esc(g)}</em></li>' for i, (a, t, n, g) in enumerate(rows))
    done = f'<div class="acts swap" data-at="{1700 + len(rows) * 350}"><div><button class="btn btn-dark" type="button" tabindex="-1" data-press="{2500 + len(rows) * 350}">{esc(button)}</button></div><span class="sent">{TICK}Done</span></div>' if button else ""
    return f'''<div class="ch{"" if button else " plain"}"><p class="ch-h">{top}</p><div class="ch-b">
          <div class="ch-m"><img class="face" src="/img/av{FACES[who]}.webp" alt="" width="34" height="34" loading="lazy"><div><b>{who}</b><p>{esc(ask)}</p></div></div>
          <div class="ch-m" data-at="800"><img class="face" src="/img/telos.webp" alt="" width="34" height="34" loading="lazy"><div><b>Telos</b><p>{esc(answer)}</p><ul>{li}</ul>{done}</div></div></div></div>'''


def slip(name, when, steps):
    """The small card in front of a chat: what ran, when, and how."""
    li = "".join(f'<li data-at="{1100 + i * 600}">{TICK}{esc(s)}</li>' for i, s in enumerate(steps))
    return f'<div class="slip"><b>{esc(name)}</b><small>{esc(when)}</small><ul>{li}</ul></div>'


def demo(d, i):
    h, line, channel, who, ask, answer, rows, button, card = d
    label = f"Sample chat. {who} asks: {ask} Telos answers: {answer}"
    return f'''<article class="band b{i % 4 + 1}{" flip" if i % 2 else ""}"><div class="band-t"><h2>{esc(h)}</h2><p>{esc(line)}</p></div>
      <div class="scene" role="img" aria-label="{html.escape(label)}">{chat(channel, who, ask, answer, rows, button)}{slip(*card)}{CURSOR if button else ""}</div></article>'''


def jobs(title, slugs, more=("See all jobs", "/use-cases/")):
    def cell(p):
        marks = "".join(logo(n, 24) for n in (p["apps"] + p["sees"])[:3]) or '<img class="face" src="/img/telos.webp" alt="" width="24" height="24" loading="lazy">'
        return f'<a class="cell" href="/use-cases/{p["slug"]}/"><span class="cell-l">{marks}</span><b>{esc(p["name"])}</b><p>{esc(p["line"])}</p></a>'
    return f'''  <section class="sec"><div class="wrap"><h2 class="big mid">{title}</h2><div class="cells teams jobs">{"".join(cell(U.BY_SLUG[s]) for s in slugs)}</div>
    <p class="more mid"><a href="{more[1]}">{more[0]}</a></p></div></section>
'''


CONTROL = '''  <section class="promise"><div class="wrap"><h2 class="big">Your company <span class="clay">stays in control.</span></h2>
    <ul><li>Approve work before it goes out</li><li>Give each person a role</li><li>Every inbox stays private to its owner</li></ul></div></section>
'''


def faq(title, faqs):
    return B.faq_block(title, [(esc(a), esc(b)) for a, b in faqs])


def page(p, kind):
    path = f"/solutions/{p['slug']}/"
    apps = ("Which apps does it work with?", f"{len(APPS)} apps connect directly, including Gmail, Outlook, Slack, HubSpot, Salesforce, Notion and QuickBooks. When you build an automation, Telos can reach around 500.")
    faqs = [*p["faqs"], OK, *([] if any("work with" in q for q, _ in p["faqs"]) else [apps]), U.COST]
    h, crumb = head(p["title"], p["desc"], path, [("Home", "/"), ("Solutions", "/solutions/"), (p["name"], path)], faqs)
    more = (f"See every {p['name'].lower()} job", f"/use-cases/{p['slug']}/") if kind == "team" else (f"See all {len(U.PAGES)} jobs Telos can do", "/use-cases/")
    who = {"team": f"{esc(p['name'])} jobs to hand over today.", "industry": "Jobs to hand over today.", "size": "Good first jobs."}[kind]
    return h + f'''<main id="top" class="so">
  <section class="so-hero"><div class="so-sun" aria-hidden="true"></div><div class="wrap"><div>{crumb}<h1>{esc(p["h1"][0])} <span class="clay">{esc(p["h1"][1])}</span></h1><p class="lead">{esc(p["lead"])}</p>{ctas()}<p class="hero-note">Free for 14 days. One price for your whole team.</p></div>{board(p["hero"])}</div></section>
{B.LOGOS}  <section class="bands" aria-label="Examples"><div class="wrap">{"".join(demo(d, i) for i, d in enumerate(p["demos"]))}</div></section>
{jobs(who, p["jobs"], more)}{CONTROL}{faq("Good to know", faqs)}{B.final(esc(p["final"]))}{SCRIPTS}''' + B.FOOTER


def tile(url, mark, name, line):
    return f'<a class="so-tile" href="{url}">{mark}<span><b>{esc(name)}</b><small>{esc(line)}</small></span></a>'


def solutions():
    faqs = [("Do we need a different plan for each team?", "One workspace covers every team, and one price covers everyone you invite."),
            ("What if our industry isn't listed?", "Telos learns your business from what you share, so it works well in many fields. Pick the page closest to yours, or book a call and we'll plan your first jobs together."), SECURITY, OK, U.COST]
    h, crumb = head("Solutions for Every Team and Industry | Morning Telos", "See how Telos helps sales, marketing, support, finance, operations and engineering, across SaaS, fintech, e-commerce, agencies and more.", "/solutions/", [("Home", "/"), ("Solutions", "/solutions/")], faqs)
    teams = "".join(f'<a class="cell" href="/solutions/{t["slug"]}/">{U.figure(U.DEPTS[t["slug"]]["figure"])}<b>{esc(t["name"])}</b><p>{esc(t["short"])}</p></a>' for t in TEAMS)
    group = lambda items: "".join(tile(f'/solutions/{p["slug"]}/', icon(p["slug"]), p["name"], p["short"]) for p in items)
    local = "".join(tile(f"/solutions/{s}/", icon(s), n, line) for s, n, line in LOCAL)
    return h + f'''<main id="top" class="so">
  <section class="so-top"><div class="wrap">{crumb}<h1>One assistant. <span class="clay">Every part of your company.</span></h1><p class="lead">Pick your team, your industry or your size, and see the work Telos can take on.</p>{ctas()}</div></section>
  <section class="sec" id="teams"><div class="wrap"><h2 class="big mid">By team</h2><div class="cells teams">{teams}</div></div></section>
  <section class="sec so-tint" id="industries"><div class="wrap"><h2 class="big mid">By industry</h2><div class="tiles">{group(INDUSTRIES)}</div></div></section>
  <section class="sec" id="size"><div class="wrap"><h2 class="big mid">By company size</h2><div class="tiles">{group(SIZES)}</div></div></section>
  <section class="sec so-tint" id="local"><div class="wrap"><h2 class="big mid">Guides for local businesses</h2><div class="tiles">{local}</div></div></section>
{CONTROL}{faq("Good to know", faqs)}{B.final("Start with one team this week. One price covers everyone you invite later.")}{SCRIPTS}''' + B.FOOTER


REACH = [("slack", "Slack", "Mention Telos in a channel or send a message"), ("team", "Email", "Forward an email to your Telos address"), ("chrome", "Chrome", "Send any web page to Telos in one click"),
         ("claude", "Claude", "Ask Telos from the Claude app"), ("chatgpt", "ChatGPT", "Ask Telos from ChatGPT")]
LINE = {"team": '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>', "chrome": '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M7 6.5h.01M10 6.5h.01"/>'}


def reach_mark(key, size=26):
    return f'<svg class="dd-ic" viewBox="0 0 24 24" aria-hidden="true">{LINE[key]}</svg>' if key in LINE else f'<img class="app-logo" src="/img/apps/{key}.svg" alt="" width="{size}" height="{size}" loading="lazy">'


def app_tile(a):
    return f'<a class="so-tile app" href="/integrations/{slug_of(a["name"])}/" data-group="{esc(a["group"])}" data-words="{html.escape((a["name"] + " " + a["line"] + " " + a["group"]).lower())}">{logo(a["name"], 34)}<span><b>{esc(a["name"])}</b><small>{esc(a["line"])}</small></span></a>'


FIND = '''<script>
(() => {
  const box = document.getElementById('find'), tiles = [...document.querySelectorAll('.so-tile.app')], tabs = [...document.querySelectorAll('.dir-tabs button')], none = document.getElementById('none'), more = document.getElementById('more');
  let group = '';
  const draw = () => {
    const words = box.value.toLowerCase().split(' ').filter(Boolean);
    let n = 0;
    tiles.forEach(t => { const on = (!group || t.dataset.group === group) && words.every(w => t.dataset.words.includes(w)); t.hidden = !on; if (on) n++; });
    document.querySelectorAll('.dir-g').forEach(g => { g.hidden = !g.querySelector('.so-tile:not([hidden])'); });
    more.hidden = !document.querySelector('.dir-auto .so-tile:not([hidden])');
    none.hidden = n > 0;
  };
  tabs.forEach(b => b.addEventListener('click', () => { group = b.dataset.g; tabs.forEach(x => x.setAttribute('aria-pressed', String(x === b))); draw(); }));
  box.addEventListener('input', draw);
  box.value = new URLSearchParams(location.search).get('q') || '';
  draw();
})();
</script>
'''


def integrations():
    faqs = [("How do we connect an app?", "An admin opens Integrations in Telos, picks the app and signs in. Most take a few clicks, and you can disconnect at any time."),
            ("What's the difference between the two lists?", f"Telos can read and update the first {len(APPS)} apps right from a chat. The second list is for automations, which run by themselves on a schedule or when something happens. You connect those apps while Telos builds the automation."),
            ("What if our app isn't here?", "Ask Telos in chat. It can look through around 500 apps for automations, and it can also work from an email or a sheet your app sends."),
            ("Can Telos delete things?", "Deleting stays in the app itself. Telos reads, adds and updates, and each change waits for your OK until you choose autopilot."), SECURITY]
    h, crumb = head("Integrations: Connect the Apps Your Team Uses | Morning Telos", f"Connect Telos to {len(APPS)} apps like Gmail, Slack, HubSpot, Salesforce, Notion and QuickBooks, and reach around 500 more with automations.", "/integrations/", [("Home", "/"), ("Integrations", "/integrations/")], faqs)
    wall = [a["name"] for a in APPS] + [n for n, _, _ in AUTOMATED]
    cell = lambda n: f'<span>{logo(n, 34)}</span>'
    rows = [wall[i::3] for i in range(3)]
    belts = "".join(f'<div class="belt{" back" if i == 1 else ""}">{"".join(map(cell, r)) * 2}</div>' for i, r in enumerate(rows))
    direct = "".join(f'<div class="dir-g"><h3>{esc(g)}</h3><div class="tiles">{"".join(app_tile(a) for a in APPS if a["group"] == g)}</div></div>' for g in GROUPS)
    auto_groups = list(dict.fromkeys(g for *_, g in AUTOMATED))
    auto = "".join(f'<div class="dir-g dir-auto"><h3>{esc(g)}</h3><div class="tiles four">' + "".join(f'<div class="so-tile app" data-group="{esc(g)}" data-words="{html.escape((n + " " + g + " automation").lower())}">{logo(n, 30)}<span><b>{esc(n)}</b><small>In automations</small></span></div>' for n, _, k in AUTOMATED if k == g) + "</div></div>" for g in auto_groups)
    tabs = '<button type="button" data-g="" aria-pressed="true">All</button>' + "".join(f'<button type="button" data-g="{esc(g)}" aria-pressed="false">{esc(g)}</button>' for g in GROUPS)
    reach = "".join(f'<div class="so-tile">{reach_mark(k, 30)}<span><b>{n}</b><small>{l}</small></span></div>' for k, n, l in REACH)
    steps = f'''<ol class="three"><li><div class="pic" aria-hidden="true"><div class="mini">{"".join(f'<p>{logo(n, 24)}<b>{n}</b><span class="so-tag ok">Connected</span></p>' for n in ["Salesforce", "Slack", "Notion", "QuickBooks"])}</div></div><h3>Connect your apps</h3></li>
      <li><div class="pic" aria-hidden="true"><div class="mini ask"><p class="ask-t">Which deals close this month, and are their invoices ready?</p><p class="ask-b"><span>+</span><span class="go-b"><svg class="ln" viewBox="0 0 24 24"><path d="M12 19V5M6 11l6-6 6 6"/></svg></span></p></div></div><h3>Ask across all of them</h3></li>
      <li><div class="pic" aria-hidden="true"><div class="mini okc"><p>{logo("QuickBooks", 24)}<b>3 invoices ready</b></p><p><small>For Northwind, Halden &amp; Co and Kite</small></p><p class="okc-b"><span class="btn btn-dark">Approve all</span><span class="btn btn-ghost">Read them</span></p></div></div><h3>Approve the work</h3></li></ol>'''
    return h + f'''<main id="top" class="so">
  <section class="so-top wall"><div class="wrap">{crumb}<h1>One assistant. <span class="clay">All your apps.</span></h1><p class="lead">Connect the tools your company runs on. Telos reads them, answers from them and gets work done in them, once you say yes.</p>{ctas(("Browse the apps", "#apps"))}</div><div class="belts" aria-hidden="true">{belts}</div></section>
  <section class="sec"><div class="wrap"><h2 class="big mid">Connect once. Then ask.</h2>{steps}</div></section>
  <section class="sec so-tint" id="apps"><div class="wrap"><h2 class="big mid">Find your apps</h2>
    <div class="dir-f"><input id="find" type="search" placeholder="Search, like HubSpot or invoices" aria-label="Search the apps"><div class="dir-tabs" role="group" aria-label="Kinds of apps">{tabs}</div></div>
    {direct}
    <div class="dir-more" id="more"><h2 class="big">Around 500 more in automations</h2><p class="lead">When you ask Telos to build an automation, it can link apps like these too. Name the ones you use, and Telos looks them up.</p></div>
    {auto}
    <p id="none" class="lead mid" role="status" hidden>That one isn&rsquo;t on this page. Ask Telos in chat, and it can look through around 500 apps.</p></div></section>
  <section class="sec" id="reach"><div class="wrap"><h2 class="big mid">Reach Telos from anywhere</h2><div class="tiles">{reach}</div></div></section>
{CONTROL}{faq("Good to know", faqs)}{B.final("Connect one app today and ask it a question. You can add the rest as you go.")}{SCRIPTS}''' + B.FOOTER.replace("</body>", FIND + "</body>")


def integration(a):
    name, slug = a["name"], slug_of(a["name"])
    path = f"/integrations/{slug}/"
    picks = [U.BY_SLUG[s] for s in a["jobs"]]
    p = picks[0]
    who = ["Maya", "Leo", "Grace", "Sam", "Nina", "Tom"][APPS.index(a) % 6]
    window = chat(p["dept"], who, p["asked"], p["answer"], [(r["value"] if r["value"] in LOGO else name, r["name"], r["why"], r["value"]) for r in p["rows"]], None)
    writes = bool(a["changes"])
    change = f"It can {join([c[0].lower() + c[1:] for c in a['changes']])}. Each change waits for your OK, until you choose autopilot." if writes else f"It only reads {name}. Anything it writes for you, like a follow-up email, waits for your OK."
    faqs = [(f"How do I connect {name}?", f"Open Integrations in Telos, pick {name} and sign in. An owner or admin can do it in a few clicks." if a["group"] != "Marketing" or name in ("Meta Ads", "Google Ads", "Facebook") else f"Open social accounts in Telos and sign in to {name}. An owner or admin can do it in a few clicks."),
            (f"What can Telos do in {name}?", f"It reads {join([r[0].lower() + r[1:] if not r.startswith(('Google', 'Meta')) else r for r in a['reads']])}. " + change),
            *a["faqs"], (f"Does the {name} integration cost extra?", "It's included in every plan. Telos is free for 14 days, and all you need is an email address. After that, Starter is $49 a month and Pro is $149 a month."),
            ("Can I disconnect it later?", f"Yes, at any time in Telos. You can also remove Telos's access from your {name} account.")]
    h, crumb = head(f"{name} AI Assistant: Connect {name} to Telos | Morning Telos" if len(name) < 9 else f"{name} AI Assistant | Morning Telos", f"{a['lead']}"[:160], path, [("Home", "/"), ("Integrations", "/integrations/"), (name, path)], faqs)
    ticks = lambda items: "".join(f"<li>{TICK}{esc(x)}</li>" for x in items)
    others = [x for x in APPS if x["group"] == a["group"] and x is not a] + [x for x in APPS if x["group"] != a["group"]]
    right = f'<div><h3>What it can change</h3><p>Each one waits for your OK.</p><ul>{ticks(a["changes"])}</ul></div>' if writes else f'<div><h3>What it writes for you</h3><p>You approve each one.</p><ul>{ticks(["Meeting notes", "To-dos with owners", "A follow-up email"])}</ul></div>'
    return h + f'''<main id="top" class="so">
  <section class="so-app"><div class="wrap"><div>{crumb}<p class="pair" aria-hidden="true"><span>{logo(name, 40)}</span><span><img class="face" src="/img/telos.webp" alt="" width="48" height="48"></span></p><h1>{esc(a["h1"][0])} <span class="clay">{esc(a["h1"][1])}</span></h1><p class="lead">{esc(a["lead"])}</p>{ctas(("See all apps", "/integrations/"))}<p class="hero-note">Free for 14 days. Included in every plan.</p></div>
    <div class="scene" role="img" aria-label="{html.escape(f'Sample chat. {who} asks: {p["asked"]} Telos answers: {p["answer"]}')}">{window}</div></div></section>
  <section class="sec"><div class="wrap"><h2 class="big mid">What Telos does in {esc(name)}</h2><div class="can"><div><h3>What it can read</h3><p>So its answers come from your work.</p><ul>{ticks(a["reads"])}</ul></div>{right}</div></div></section>
{jobs(f"{esc(name)} jobs to try first.", a["jobs"])}{CONTROL}{faq(f"Questions about {esc(name)}", faqs)}
  <section class="sec"><div class="wrap"><h2 class="big mid">Works well together</h2><div class="tiles">{"".join(app_tile(x) for x in others[:6])}</div><p class="more mid"><a href="/integrations/">See all integrations</a></p></div></section>
{B.final(f"Connect {esc(name)} and ask one question. You&rsquo;ll see what it can do right away.")}{SCRIPTS}''' + B.FOOTER


def join(items):
    return items[0] if len(items) == 1 else ", ".join(items[:-1]) + " and " + items[-1]


def built():
    out = {"solutions": solutions(), "integrations": integrations()}
    for kind, items in (("team", TEAMS), ("industry", INDUSTRIES), ("size", SIZES)):
        out |= {f"solutions/{p['slug']}": page(p, kind) for p in items}
    return out | {f"integrations/{slug_of(a['name'])}": integration(a) for a in APPS}


if __name__ == "__main__":
    out = built()
    for path, text in out.items():
        assert "—" not in text[text.index("<main"):text.index("</main>")], f"{path} has a long dash"
        f = B.ROOT / path / "index.html"
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_text(text)
    sitemap([f"{U.SITE}/{p}/" for p in out])
    print("wrote", len(out), "pages")
