#!/usr/bin/env python3
"""Builds the solution pages (site/solutions/: teams, industries, company sizes and the page that lists them) and the
integration pages (site/integrations/). The words are in scripts/pages/. build_solution.py builds the local business
guides, which share the same address. Usage: python3 scripts/build_solutions.py"""
import html
import json
import re
import sys
import pathlib
import urllib.parse

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import build_service as B  # noqa: E402
import build_use_case as U  # noqa: E402
from build_agent import sitemap  # noqa: E402
from pages.icons import icon  # noqa: E402
from pages.app_demos import NEW, SHOW  # noqa: E402
from pages.integrations import APPS, GROUPS, POPULAR  # noqa: E402
from pages.solutions import INDUSTRIES, SECURITY, SIZES, TEAMS  # noqa: E402

SIGN_UP = "https://chat.morningtelos.com/#signup"
# Opens Telos with a question typed in, ready to send.
ASK = "https://chat.morningtelos.com/?ask={}#signup"
esc = lambda s: html.escape(s, quote=False).replace("'", "&rsquo;")
LOCAL = [
    ("clinics", "Dental & medical clinics", "Your front desk, with backup"), ("home-services", "Home services", "Every lead answered while you work"),
    ("real-estate", "Real estate", "Every buyer hears back fast"), ("law-firms", "Law firms", "More consultations, more billable time"),
    ("accounting", "Accounting firms", "Documents in on time"), ("insurance", "Insurance agencies", "Quotes out fast, renewals on time"),
    ("fitness", "Fitness studios & gyms", "More members, more time to coach"),
]
APPS = APPS + NEW
# Every app Telos can connect: scripts/fetch_apps.py.
ALL = json.loads(pathlib.Path(__file__).with_name("pages").joinpath("apps.json").read_text())
CHAT = sum(a["chat"] for a in ALL)
MANY = len(ALL) // 50 * 50
LOGO = {a["name"]: f'/img/dir/{a["pic"]}' for a in ALL} | {n: f"/img/apps/{f}.svg" for n, f in (U.LOGO | U.SEEN).items()}
BY_APP = {a["name"]: a for a in APPS}
assert set(U.LOGO) <= set(BY_APP) == set(SHOW), "every page has its sample screens"
assert set(BY_APP) <= {a["name"] for a in ALL if a["chat"]}, "an app with a page works in chat"
assert set(POPULAR) <= {a["name"] for a in ALL}, set(POPULAR) - {a["name"] for a in ALL}
assert all(a["group"] in GROUPS for a in APPS)
FACES = {"Maya": 1, "Tom": 2, "Leo": 3, "Grace": 4, "Sam": 5, "Nina": 6}
TICK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>'
MICROSOFT = {"Outlook", "Microsoft Teams", "Microsoft Excel", "OneDrive", "SharePoint"}
BUBBLE = '<svg viewBox="0 0 24 24" role="img" aria-label="Works in chat"><path d="M4 11.5a7.5 7.5 0 0 1 7.5-7.5h1a7.5 7.5 0 0 1 0 15H5.5L4 20.5z"/></svg>'
ARROW = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>'
CLOCK = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>'
CURSOR = '<svg class="cur" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3l14 8-6 1.5L10 19z"/></svg>'
OK = ("Do we approve what it does?", "Yes. Telos drafts the work and asks for approval before it sends or changes anything. When you trust a job, you can switch it to autopilot.")
CSS = '<link rel="stylesheet" href="/assets/home.css">\n<link rel="stylesheet" href="/assets/solutions.css">\n'
SCRIPTS = '  <script src="/assets/figures.js" defer></script>\n  <script src="/assets/home.js" defer></script>\n'


def slug_of(name):
    return U.address(name)


def logo(name, size=26):
    if not name:
        return f'<span class="so-dot" style="width:{size}px;height:{size}px" aria-hidden="true"></span>'
    return f'<img class="app-logo" src="{LOGO[name]}" alt="" width="{size}" height="{size}" loading="lazy">'


def ctas(second=("Book a demo", "/book/")):
    return f'<div class="hero-ctas"><a class="btn btn-dark btn-lg" href="{SIGN_UP}">Start free</a><a class="btn btn-ghost btn-lg" href="{second[1]}">{second[0]}</a></div>'


def head(title, desc, path, trail, faqs=()):
    crumb, schema = U.crumbs(trail)
    h = U.head_for(title, desc, path, [schema] + ([U.faq_schema(faqs)] if faqs else [])).replace(f"<style>{U.CSS}</style>\n", CSS)
    return h, crumb


def state(title, word):
    """The end of a row: where the work stands, or a button to approve it yourself."""
    if word == "Needs your approval":
        return f'<button type="button" class="yes" data-yes aria-label="Approve: {html.escape(title)}">Approve</button>'
    return f'<em class="so-tag">{esc(word)}</em>'


def board(hero):
    """The window beside a page's headline: one number and four pieces of work."""
    label, big, sub, rows = hero
    li = "".join(f'<li>{logo(a)}<span><b>{esc(t)}</b><small>{esc(n)}</small></span>{state(t, g)}</li>' for a, t, n, g in rows)
    return f'''<div class="board" role="group" aria-label="Sample you can try: {esc(label)}"><p class="board-h"><img class="face" src="/img/telos.webp" alt="" width="30" height="30"><b>{esc(label)}</b><small>Sample</small></p>
        <p class="board-n"><strong>{esc(big)}</strong><span>{esc(sub)}</span></p><ul>{li}</ul></div>'''


def chat(channel, who, ask, answer, rows, button, own=False):
    """A question and Telos's answer. A chat with own, or that ends in a button, is drawn as Telos's own app, the rest as Slack."""
    top = f'<img class="face" src="/img/telos.webp" alt="" width="24" height="24" loading="lazy"><b>Telos</b>' if button or own else f'{logo("Slack", 20)}<b># {esc(channel)}</b>'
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


def jobs(title, slugs, more=("See all jobs", "/use-cases/"), app=None):
    def cell(p):
        marks = "".join(logo(n, 24) for n in ([app] if app else (p["apps"] + p["sees"])[:3])) or '<img class="face" src="/img/telos.webp" alt="" width="24" height="24" loading="lazy">'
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
    apps = ("Which apps does it work with?", f"More than {MANY} apps, including Gmail, Outlook, Slack, HubSpot, Salesforce, Notion and QuickBooks. {CHAT} of them work right in chat, and you can use the rest in automations.")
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
    return f'<a class="so-tile" href="/integrations/{slug_of(a["name"])}/">{logo(a["name"], 34)}<span><b>{esc(a["name"])}</b><small>{esc(a["line"])}</small></span></a>'


def dir_app(a, first):
    """One app in the directory. The ones with a page are links."""
    name = a["name"]
    tag, link = ("a", f' href="/integrations/{slug_of(name)}/"') if name in BY_APP else ("span", "")
    words = f'{name} {a["line"]} {a["group"]}'.lower()
    return f'<li data-g="{esc(a["group"])}" data-w="{html.escape(words)}"{" data-chat" if a["chat"] else ""}{" data-top" if first else ""}><{tag} class="dir-a"{link}>{logo(name, 28)}<b>{esc(name)}</b>{BUBBLE if a["chat"] else ""}</{tag}></li>'


FIND = '''<script>
(() => {
  const box = document.getElementById('find'), dir = document.getElementById('dir'), all = [...dir.children], tabs = [...document.querySelectorAll('.dir-tabs button')], chat = document.getElementById('chat-only');
  const none = document.getElementById('none'), more = document.getElementById('more'), count = document.getElementById('count');
  let group = '', open = false;
  const draw = () => {
    const words = box.value.toLowerCase().split(' ').filter(Boolean), browsing = !group && !words.length && !chat.checked;
    let n = 0;
    /* A name that starts with the search comes first. */
    all.forEach(a => {
      const on = (!group || a.dataset.g === group) && (!chat.checked || 'chat' in a.dataset) && words.every(w => a.dataset.w.includes(w));
      if (on) n++;
      a.hidden = !on || (browsing && !open && !('top' in a.dataset));
      a.style.order = words.length && a.dataset.w.startsWith(words[0]) ? -1 : '';
    });
    more.hidden = !browsing || open;
    none.hidden = n > 0;
    count.textContent = n === 1 ? '1 app' : n + ' apps';
  };
  tabs.forEach(b => b.addEventListener('click', () => { group = b.dataset.g; tabs.forEach(x => x.setAttribute('aria-pressed', String(x === b))); draw(); }));
  box.addEventListener('input', draw);
  chat.addEventListener('change', draw);
  more.addEventListener('click', () => { open = true; const next = all.find(a => a.hidden); draw(); const link = next && next.querySelector('a'); if (link) link.focus({ preventScroll: true }); });
  box.value = new URLSearchParams(location.search).get('q') || '';
  draw();
})();
</script>
'''


def integrations():
    faqs = [("How do we connect an app?", "An admin opens Integrations in Telos, picks the app and signs in. Apps you use in automations connect while Telos builds the automation, and some of those ask for a key from the app\u2019s settings. You can disconnect any of them later."),
            ("What does \"Works in chat\" mean?", f"Telos can work with those {CHAT} apps right from a chat: ask a question, or ask for a change and approve it. You can use the others in automations, which run by themselves on a schedule or when something happens."),
            ("What if our app isn't here?", "Tell Telos what you use, and it will suggest a way. It can also work from an email or a sheet your app sends."),
            ("Can Telos delete things?", "Deleting stays in the app itself. Telos reads, adds and updates, and each change waits for your approval until you choose autopilot."), SECURITY]
    h, crumb = head("Integrations: Connect the Apps Your Team Uses | Morning Telos", f"Connect Telos to more than {MANY} apps, like Gmail, Slack, HubSpot, Salesforce, Notion and QuickBooks. Ask questions, get work done and build automations.", "/integrations/", [("Home", "/"), ("Integrations", "/integrations/")], faqs)
    wall = [n for n in POPULAR if n != "OpenAI"][:60]
    cell = lambda n: f'<span>{logo(n, 34)}</span>'
    belts = "".join(f'<div class="belt{" back" if i == 1 else ""}">{"".join(map(cell, wall[i::3])) * 2}</div>' for i in range(3))
    by_name = {a["name"]: a for a in ALL}
    listed = [by_name[n] for n in POPULAR] + sorted((a for a in ALL if a["name"] not in POPULAR), key=lambda a: a["name"].lower())
    directory = "".join(dir_app(a, i < 48) for i, a in enumerate(listed))
    sizes = {g: sum(a["group"] == g for a in ALL) for g in dict.fromkeys(a["group"] for a in ALL)}
    tabs = f'<button type="button" data-g="" aria-pressed="true">All <small>{len(ALL)}</small></button>' + "".join(f'<button type="button" data-g="{esc(g)}" aria-pressed="false">{esc(g)} <small>{n}</small></button>' for g, n in sizes.items())
    reach = "".join(f'<div class="so-tile">{reach_mark(k, 30)}<span><b>{n}</b><small>{l}</small></span></div>' for k, n, l in REACH)
    steps = f'''<ol class="three"><li><div class="pic" aria-hidden="true"><div class="mini">{"".join(f'<p>{logo(n, 24)}<b>{n}</b><span class="so-tag ok">Connected</span></p>' for n in ["Salesforce", "Slack", "Notion", "QuickBooks"])}</div></div><h3>Connect your apps</h3></li>
      <li><div class="pic" aria-hidden="true"><div class="mini ask"><p class="ask-t">Which deals close this month, and are their invoices ready?</p><p class="ask-b"><span>+</span><span class="go-b"><svg class="ln" viewBox="0 0 24 24"><path d="M12 19V5M6 11l6-6 6 6"/></svg></span></p></div></div><h3>Ask across all of them</h3></li>
      <li><div class="pic" aria-hidden="true"><div class="mini okc"><p>{logo("QuickBooks", 24)}<b>3 invoices ready</b></p><p><small>For Northwind, Halden &amp; Co and Kite</small></p><p class="okc-b"><span class="btn btn-dark">Approve all</span><span class="btn btn-ghost">Read them</span></p></div></div><h3>Approve the work</h3></li></ol>'''
    return h + f'''<main id="top" class="so">
  <section class="so-top wall"><div class="wrap">{crumb}<h1>One assistant. <span class="clay">All your apps.</span></h1><p class="lead">Connect the tools your company runs on. Telos reads them, answers from them and gets work done in them, once you say yes.</p>{ctas(("Browse the apps", "#apps"))}</div><div class="belts" aria-hidden="true">{belts}</div></section>
  <section class="sec"><div class="wrap"><h2 class="big mid">Connect once. Then ask.</h2>{steps}</div></section>
  <section class="sec so-tint" id="apps"><div class="wrap"><h2 class="big mid">{MANY}+ apps, ready to connect.</h2>
    <div class="dir-f"><input id="find" type="search" placeholder="Search, like HubSpot or invoices" aria-label="Search the apps"></div>
    <div class="dir-box"><div class="dir-tabs" role="group" aria-label="Kinds of apps">{tabs}</div>
      <div class="dir-list"><div class="dir-bar"><span id="count" role="status">{len(ALL)} apps</span><label class="dir-sw"><input type="checkbox" id="chat-only" role="switch"><span aria-hidden="true"></span>{BUBBLE.replace(' role="img" aria-label="Works in chat"', ' aria-hidden="true"')}Works in chat</label></div>
      <ul class="dir" id="dir">{directory}</ul>
      <p id="none" hidden>That one isn&rsquo;t here yet. Ask Telos in chat, and it will suggest a way to work with it.</p>
      <button class="btn btn-ghost" id="more" type="button" hidden>Show all {len(ALL)} apps</button></div></div></div></section>
  <section class="sec" id="reach"><div class="wrap"><h2 class="big mid">Reach Telos from anywhere</h2><div class="tiles five">{reach}</div></div></section>
{CONTROL}{faq("Good to know", faqs)}{B.final("Connect one app today and ask it a question. You can add the rest as you go.")}{SCRIPTS}''' + B.FOOTER.replace("</body>", FIND + "</body>")


def approve(name, d, mark):
    """A change that waits: what it is, its three details and the button."""
    title, lines, button = d
    li = "".join(f'<div data-at="{300 + i * 250}"><dt>{esc(k)}</dt><dd>{esc(v)}</dd></div>' for i, (k, v) in enumerate(lines))
    return f'''<div class="scene" role="img" aria-label="{html.escape(f"Sample: {title}, waiting for your approval")}"><div class="ap"><p class="ap-h">{mark}<b>{esc(title)}</b><em class="so-tag warm">Needs your approval</em></p><dl>{li}</dl>
          <div class="acts swap"><div><button class="btn btn-dark" type="button" tabindex="-1" data-press="1500">{esc(button)}</button><span class="btn btn-ghost">Edit</span></div><span class="sent">{TICK}Done</span></div></div>{CURSOR}</div>'''


def flow(d):
    """An automation: when it runs, and its three steps."""
    name, when, steps = d
    li = "".join(f'<li data-at="{400 + i * 500}">{logo(app, 26)}<span><b>{esc(app)}</b><small>{esc(step)}</small></span></li>' for i, (app, step) in enumerate(steps))
    return f'''<div class="scene" role="img" aria-label="{html.escape(f"Sample automation: {name}. {when}")}"><div class="fl"><p class="fl-h"><b>{esc(name)}</b><span class="fl-on">On</span></p><p class="fl-w">{CLOCK}{esc(when)}</p><ol>{li}</ol></div></div>'''


def integration(a):
    name, slug = a["name"], slug_of(a["name"])
    path = f"/integrations/{slug}/"
    who, ask, answer, rows, change, auto, tries = SHOW[name]
    writes = bool(a["changes"])
    social = name in ("LinkedIn", "Instagram", "TikTok")
    can = f"It can {join([c[0].lower() + c[1:] for c in a['changes']])}. Each change waits for your approval, until you choose autopilot." if writes else f"It only reads {name}. Anything it writes for you in another app waits for your approval."
    faqs = [(f"How do I connect {name}?", f"Open social accounts in Telos and sign in to {name}. An owner or admin can do it in a few clicks." if social else f"Open Integrations in Telos, pick {name} and sign in. An owner or admin can do it in a few clicks." + (" Some companies ask their Microsoft admin to approve new apps first." if name in MICROSOFT else "")),
            (f"What can Telos do in {name}?", f"It reads {join([r[0].lower() + r[1:] if not r.startswith(('Google', 'Meta')) else r for r in a['reads']])}. " + can),
            *a["faqs"], (f"Does the {name} integration cost extra?", "It's included in every plan. Telos is free for 14 days, and all you need is an email address. After that, Starter is $49 a month and Pro is $149 a month."),
            ("Can I disconnect it later?", f"Yes, at any time in Telos. You can also remove Telos's access from your {name} account.")]
    h, crumb = head(f"{name} AI Assistant: Connect {name} to Telos | Morning Telos" if len(name) < 9 else f"{name} AI Assistant | Morning Telos", f"{a['lead']}"[:160], path, [("Home", "/"), ("Integrations", "/integrations/"), (name, path)], faqs)
    chips = lambda items: "".join(f"<li>{TICK}{esc(x)}</li>" for x in items)
    others = [x for x in APPS if x["group"] == a["group"] and x is not a] + [x for x in APPS if x["group"] != a["group"]]
    telos = '<img class="face" src="/img/telos.webp" alt="" width="26" height="26" loading="lazy">'
    does = f'<div><h3>It can change</h3><ul>{chips(a["changes"])}</ul></div>' if writes and not social else f'<div><h3>It can do</h3><ul>{chips(["Write posts in your voice", "Plan the whole week", "Schedule what you approve"] if social else ["Write notes and summaries", "List to-dos with owners", "Draft emails and updates"])}</ul></div>'
    asks = "".join(f'<li data-at="{200 + i * 350}"><a href="{ASK.format(urllib.parse.quote(q))}">{esc(q)}{ARROW}</a></li>' for i, q in enumerate(tries))
    return h + f'''<main id="top" class="so">
  <section class="so-app"><div class="wrap"><div>{crumb}<p class="so-mark" aria-hidden="true">{logo(name, 44)}</p><h1>{esc(a["h1"][0])} <span class="clay">{esc(a["h1"][1])}</span></h1><p class="lead">{esc(a["lead"])}</p>{ctas(("See all apps", "/integrations/"))}<p class="hero-note">Free for 14 days. Included in every plan.</p></div>
    <div class="scene" role="img" aria-label="{html.escape(f"Sample chat. {who} asks: {ask} Telos answers: {answer}")}">{chat("", who, ask, answer, rows, None, True)}</div></div></section>
  <section class="sec"><div class="wrap"><h2 class="big mid">Get more done in {esc(name)}.</h2><div class="bento">
    <article class="b1"><h3>{"It writes the update." if writes else "It writes the next step."} You say yes.</h3>{approve(name, change, logo(name, 28) if writes else telos)}</article>
    <article class="b2"><h3>It runs while you do other work.</h3>{flow(auto)}</article>
    <article class="b3 asks"><h3>Try asking</h3><ul class="scene">{asks}</ul></article>
    <article class="b5 can"><div><h3>It can read</h3><ul>{chips(["Your posts", "How each one did", "The ideas you share"] if social else a["reads"])}</ul></div>{does}</article></div></div></section>
{jobs(f"Good first jobs for {esc(name)}.", a["jobs"], app=name)}{CONTROL}{faq(f"Questions about {esc(name)}", faqs)}
  <section class="sec"><div class="wrap"><h2 class="big mid">Works well with</h2><div class="tiles">{"".join(app_tile(x) for x in others[:6])}</div><p class="more mid"><a href="/integrations/">See all {len(ALL)} apps</a></p></div></section>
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
