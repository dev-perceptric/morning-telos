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
from pages.app_more import MORE  # noqa: E402
from pages.howtos import ACTIONS, HOWTOS, MAKE  # noqa: E402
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
# What each app outside catalog.ts and more.ts can do in chat: scripts/fetch_catalog.mjs.
BETA = json.loads(pathlib.Path(__file__).with_name("pages").joinpath("beta.json").read_text())
ASK_US = lambda a: a.get("by") == "ours"  # it needs a sign-in of ours first, so nobody can connect it in chat yet
in_chat = lambda a: a["chat"] or ("kit" in a and not ASK_US(a))
CHAT = f"{sum(map(in_chat, ALL)) // 50 * 50:,}+"
# The number we say out loud leaves out the apps nobody can connect yet.
MANY = f'{sum(not (a.get("beta") and ASK_US(a)) for a in ALL) // 50 * 50:,}'
LOGO = {a["name"]: f'/img/dir/{a["pic"]}' for a in ALL} | {n: f"/img/apps/{f}.svg" for n, f in (U.LOGO | U.SEEN).items()}
BY_APP = {a["name"]: a for a in APPS}
assert set(U.LOGO) <= set(BY_APP) == set(SHOW), "every page has its sample screens"
assert set(BY_APP) <= {a["name"] for a in ALL if a["chat"]}, "an app with a page works in chat"
assert set(POPULAR) <= {a["name"] for a in ALL}, set(POPULAR) - {a["name"] for a in ALL}
assert all(a["group"] in GROUPS for a in APPS)
# Stock portraits from Unsplash (free for commercial use), saved by scripts/fetch_faces.py. The names are made up.
FACES = {n: i + 1 for i, n in enumerate(["Maya", "Tom", "Leo", "Grace", "Sam", "Nina", "Ava", "Ben", "Ruth", "Omar", "Kate", "Finn"])}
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


def ctas(second=None):
    other = f'<a class="btn btn-ghost btn-lg" href="{second[1]}">{second[0]}</a>' if second else ""
    return f'<div class="hero-ctas"><a class="btn btn-dark btn-lg" href="{SIGN_UP}">Start free</a>{other}</div>'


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


def dir_app(a, first):
    """One app in the directory."""
    name = a["name"]
    words = f'{name} {a["line"]} {a["group"]}'.lower()
    return f'<li data-g="{esc(a["group"])}" data-w="{html.escape(words)}"{" data-chat" if in_chat(a) else ""}{" data-top" if first else ""}><a class="dir-a" href="/integrations/{slug_of(name)}/">{logo(name, 28)}<b>{esc(name)}</b>{BUBBLE if in_chat(a) else ""}</a></li>'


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
    count.textContent = n === 1 ? '1 app' : n.toLocaleString('en-US') + ' apps';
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
    faqs = [("How do we connect an app?", "An admin opens Integrations in Telos, picks the app and signs in. Apps you use in automations connect while Telos builds the automation, and some apps ask for a key from their settings. You can disconnect any of them later."),
            ("What does \"Works in chat\" mean?", f"Telos can work with those {CHAT} apps right from a chat: ask a question, or ask for a change and approve it. You can use the others in automations, which run by themselves on a schedule or when something happens."),
            ("What does the beta label mean?", "We haven\u2019t tried every step in that app ourselves yet. You can connect it and use it in chat today, and every change waits for your approval, even on autopilot."),
            ("What if our app isn't here?", "A few apps need a sign-in we set up for you first, and their page shows how to ask. For anything else, tell Telos what you use, and it will suggest a way. It can also work from an email or a sheet your app sends."),
            ("Can Telos delete things?", "Deleting stays in the app itself. Telos reads, adds and updates, and each change waits for your approval until you choose autopilot."), SECURITY]
    h, crumb = head(f"AI Employee for {MANY}+ Apps: Integrations | Morning Telos", f"Telos is an AI employee for more than {MANY} apps, like Gmail, Slack, HubSpot and QuickBooks. Ask questions, hand over work and build automations by chat.", "/integrations/", [("Home", "/"), ("Integrations", "/integrations/")], faqs)
    wall = [n for n in POPULAR if n != "OpenAI"][:60]
    cell = lambda n: f'<span>{logo(n, 34)}</span>'
    belts = "".join(f'<div class="belt{" back" if i == 1 else ""}">{"".join(map(cell, wall[i::3])) * 2}</div>' for i in range(3))
    by_name = {a["name"]: a for a in ALL}
    listed = [by_name[n] for n in POPULAR] + sorted((a for a in ALL if a["name"] not in POPULAR), key=lambda a: a["name"].lower())
    directory = "".join(dir_app(a, i < 48) for i, a in enumerate(listed))
    sizes = {g: sum(a["group"] == g for a in ALL) for g in dict.fromkeys(a["group"] for a in ALL)}
    tabs = f'<button type="button" data-g="" aria-pressed="true">All <small>{len(ALL):,}</small></button>' + "".join(f'<button type="button" data-g="{esc(g)}" aria-pressed="false">{esc(g)} <small>{n}</small></button>' for g, n in sizes.items())
    reach = "".join(f'<div class="so-tile">{reach_mark(k, 30)}<span><b>{n}</b><small>{l}</small></span></div>' for k, n, l in REACH)
    steps = f'''<ol class="three"><li><div class="pic" aria-hidden="true"><div class="mini">{"".join(f'<p>{logo(n, 24)}<b>{n}</b><span class="so-tag ok">Connected</span></p>' for n in ["Salesforce", "Slack", "Notion", "QuickBooks"])}</div></div><h3>Connect your apps</h3></li>
      <li><div class="pic" aria-hidden="true"><div class="mini ask"><p class="ask-t">Which deals close this month, and are their invoices ready?</p><p class="ask-b"><span>+</span><span class="go-b"><svg class="ln" viewBox="0 0 24 24"><path d="M12 19V5M6 11l6-6 6 6"/></svg></span></p></div></div><h3>Ask across all of them</h3></li>
      <li><div class="pic" aria-hidden="true"><div class="mini okc"><p>{logo("QuickBooks", 24)}<b>3 invoices ready</b></p><p><small>For Northwind, Halden &amp; Co and Kite</small></p><p class="okc-b"><span class="btn btn-dark">Approve all</span><span class="btn btn-ghost">Read them</span></p></div></div><h3>Approve the work</h3></li></ol>'''
    return h + f'''<main id="top" class="so">
  <section class="so-top wall"><div class="wrap">{crumb}<h1>One AI employee. <span class="clay">All your apps.</span></h1><p class="lead">Connect the tools your company runs on. Telos reads them, answers from them and gets work done in them, once you say yes.</p>{ctas(("Browse the apps", "#apps"))}<ul class="so-ticks"><li>{TICK}Free for 14 days</li><li>{TICK}No card needed</li><li>{TICK}{MANY}+ apps</li></ul></div><div class="belts" aria-hidden="true">{belts}</div></section>
  <section class="sec so-tint" id="apps"><div class="wrap"><h2 class="big mid">{MANY}+ apps, ready to connect.</h2>
    <div class="dir-f"><input id="find" type="search" placeholder="Search, like HubSpot or invoices" aria-label="Search the apps"></div>
    <div class="dir-box"><div class="dir-tabs" role="group" aria-label="Kinds of apps">{tabs}</div>
      <div class="dir-list"><div class="dir-bar"><span id="count" role="status">{len(ALL):,} apps</span><label class="dir-sw"><input type="checkbox" id="chat-only" role="switch"><span aria-hidden="true"></span>{BUBBLE.replace(' role="img" aria-label="Works in chat"', ' aria-hidden="true"')}Works in chat</label></div>
      <ul class="dir" id="dir">{directory}</ul>
      <p id="none" hidden>That one isn&rsquo;t here yet. Ask Telos in chat, and it will suggest a way to work with it.</p>
      <button class="btn btn-ghost" id="more" type="button" hidden>Show all {len(ALL):,} apps</button></div></div></div></section>
  <section class="sec"><div class="wrap"><h2 class="big mid">Connect once. Then ask.</h2>{steps}</div></section>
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


# Jobs to suggest for an app with no list of its own, by its group.
GROUP_JOBS = {"Sales and CRM": ["clean-up-the-pipeline", "brief-me-before-every-call", "fix-missing-contact-details"], "Email and chat": ["write-a-status-update", "answer-team-questions", "find-unanswered-emails"],
              "Support": ["watch-reply-times", "weekly-voice-of-the-customer", "weekly-support-report"], "Docs and files": ["sum-up-a-long-document", "write-a-process-guide", "check-a-contract-question"],
              "Projects": ["chase-late-tasks", "write-a-status-update", "remind-owners-of-due-dates"], "Finance and stores": ["weekly-business-report", "find-odd-numbers", "track-supplier-orders"],
              "Meetings and booking": ["brief-me-before-every-call", "write-a-status-update", "answer-team-questions"], "People and hiring": ["track-job-applicants", "write-a-policy", "hand-off-work-before-time-off"],
              "Engineering": ["flag-stuck-issues", "write-release-notes", "find-duplicate-issues"]}
OTHER_JOBS = ["weekly-business-report", "write-a-status-update", "find-odd-numbers"]
ADDRESS = "https://chat.morningtelos.com/api/mcp"
NAMED = {a["name"]: a for a in ALL}
actions_of = lambda name: ACTIONS.get(NAMED[name]["id"]) or {}
# Apps in chat with actions of their own also work from Claude and ChatGPT. Social accounts connect another way.
AI_APPS = [a["name"] for a in ALL if a["chat"] and not a.get("beta") and a["id"] in ACTIONS]
GUIDES = {}
for _p in HOWTOS:
    GUIDES.setdefault(_p["app"], []).append(_p)


def an(name):
    return "an" if name[0] in "AEIO" and not name.startswith(("One", "Eu", "Uni")) else "a"


def action_list(title, line, x):
    """One list of an app's actions: the first 12, and the rest behind a button."""
    li = lambda names: "".join(f"<li>{TICK}{esc(n)}</li>" for n in names)
    more, left = x["names"][12:], x["n"] - len(x["names"])
    rest = f'<details><summary>Show {len(more)} more</summary><ul>{li(more)}</ul>{f"<p>And {left} more for setup and special cases.</p>" if left > 0 else ""}</details>' if more else ""
    return f'<div class="acts-l"><h3>{title} <small>{x["n"]}</small></h3><p>{line}</p><ul>{li(x["names"][:12])}</ul>{rest}</div>'


def actions_block(name, title=None):
    a, x = NAMED[name], actions_of(name)
    if "kit" in a and (a.get("beta") or not ASK_US(a)):
        x = x | {k: BETA[a["kit"]][k] for k in ("read", "write")}
        reads, writes = "Most run as soon as you ask. If the app doesn\u2019t mark one as safe to read, it waits for your OK.", "Each one waits for your approval, even on autopilot, while this app is in beta."
    else:
        reads, writes = "These run as soon as you ask.", "Each one waits for your approval, until you choose autopilot."
    lists = [("Reads", reads, x.get("read")), ("Changes", writes, x.get("write")),
             ("Starts an automation", f"When this happens in {esc(name)}, Telos gets to work.", x.get("when")), ("Does in an automation", "Telos can use these as steps.", x.get("do"))]
    lists = [(t, l, v) for t, l, v in lists if v and v["names"]]
    if not lists:
        return ""
    n = sum(v["n"] for *_, v in lists)
    return f'''  <section class="sec so-tint" id="actions"><div class="wrap"><h2 class="big mid">{title or f"{n} {esc(name)} {'action' if n == 1 else 'actions'}, ready to use"}</h2>
    <div class="acts-g{" one" if len(lists) == 1 else ""}">{"".join(action_list(*l) for l in lists)}</div></div></section>
'''


def ai_block(name):
    """Links to the guides for using an app from Claude and ChatGPT."""
    card = lambda who, line: f'<a class="so-tile" href="/how-to/connect-{slug_of(name)}-to-{who.lower()}/">{logo(name, 34)}<span><b>Use {esc(name)} in {who}</b><small>{line}</small></span></a>'
    return f'''  <section class="sec"><div class="wrap"><h2 class="big mid">Already working in Claude or ChatGPT?</h2><p class="lead mid-l">Add Telos to it once. Then you can ask about {esc(name)} right there, and every change still waits for your approval.</p>
    <div class="tiles two">{card("Claude", "Works on every Claude plan")}{card("ChatGPT", "For Business, Enterprise and Edu")}</div></div></section>
'''


def asks_list(tries, first=0):
    """Questions to try, each asked by a different person."""
    names = list(FACES)
    return "".join(f'<li data-at="{200 + i * 350}"><a href="{ASK.format(urllib.parse.quote(q))}">{T.person(names[(first + i) % 12], 36)}<span>{esc(q)}</span>{ARROW}</a></li>' for i, q in enumerate(tries))


def guides_block(name, skip=None, title=None):
    got = [p for p in GUIDES.get(name, []) if p["slug"] != skip][:6]
    if not got:
        return ""
    return f'''  <section class="sec"><div class="wrap"><h2 class="big mid">{title or f"How-to guides for {esc(name)}"}</h2><div class="tiles">{"".join(guide_tile(p) for p in got)}</div></div></section>
'''


def guide_tile(p):
    return f'<a class="so-tile" href="/how-to/{p["slug"]}/">{logo(p["app"], 34)}<span><b>{esc(p["title"])}</b><small>{esc(p["r"]["topic"])}</small></span></a>'


def near(name, n=6):
    """Apps of the same kind, the ones people know first, starting after this one so every app gets linked."""
    g = [a for a in ALL if a["group"] == NAMED[name]["group"]]
    known = [a for a in g if a["name"] in POPULAR and a["name"] != name][:2]
    i = next(i for i, a in enumerate(g) if a["name"] == name)
    return (known + [a for a in g[i + 1:] + g[:i] if a not in known])[:n]


def near_tiles(name):
    line = lambda a: a["line"] or f'{a["group"]}, {"on request" if ASK_US(a) and a.get("beta") else "in beta" if a.get("beta") else "in automations"}'
    return "".join(f'<a class="so-tile" href="/integrations/{slug_of(a["name"])}/">{logo(a["name"], 34)}<span><b>{esc(a["name"])}</b><small>{esc(line(a))}</small></span></a>' for a in near(name))


COST_APP = "It\u2019s included. Telos is free for 14 days, and all you need is an email address. After that, it\u2019s $59 a month for your whole team, with 4,000 credits."


def auto_words(name):
    """What an app that only works in automations can do, in sentences built from its own triggers and actions."""
    x = actions_of(name)
    when, do = (x.get("when") or {"names": []})["names"], (x.get("do") or {"names": []})["names"]
    makes = [n for n in do if re.search(MAKE, n, re.I)] or [n for n in do if not re.match(r"(get|list|find|search|read|retrieve|fetch|look)", n, re.I)]
    reads = [n for n in do if re.match(r"(get|list|find|search|read|retrieve|fetch|look)", n, re.I)]
    one = when[0] if when else None
    act = (makes or reads or [None])[0]
    first = ((f"{name} to Slack", f"When {name} reports \u201c{one}\u201d", [(name, f"Starts with \u201c{one}\u201d"), ("Gmail", "Drafts a short email about it"), ("Slack", "Tells your team")]) if one else
             (f"{name} on Mondays", "Every Monday at 8am", [(name, f"Runs \u201c{act}\u201d" if act else "Does the step you describe"), ("Gmail", "Drafts a short summary"), ("Slack", "Tells your team")]))
    second = ((f"New rows to {name}", "When a row is added to your sheet", [("Google Sheets", "Reads the new row"), (name, f"Runs \u201c{makes[0]}\u201d"), ("Slack", "Says it\u2019s done")]) if makes else
              (f"Weekly look at {name}", "Every Friday at 4pm", [(name, f"Runs \u201c{reads[0]}\u201d" if reads else "Starts with the newest item"), ("Google Sheets", "Adds a row"), ("Gmail", "Drafts the weekly note")]))
    tries = [f"When {name} reports \u201c{t}\u201d, write a short summary and send it to me in Slack." for t in when[:2]]
    tries += [f"When a row is added to my Google Sheet, use \u201c{m}\u201d in {name}." for m in makes[:2]]
    tries += [f"Every Monday at 8am, use \u201c{r}\u201d in {name} and email me a summary." for r in reads[:2]]
    tries += [f"What can I automate with {name}?", f"Build an automation that uses {name} every Friday.", f"Which of my other apps work well with {name}?"]
    return x, when, makes + reads, first, second, tries[:3]


def quoted(names):
    return join([f"\u201c{n}\u201d" for n in names])


def auto_app(a):
    """The page of an app that works in automations."""
    name, path = a["name"], f"/integrations/{slug_of(a['name'])}/"
    x, when, do, first, second, tries = auto_words(name)
    n = sum(v["n"] for v in x.values() if isinstance(v, dict) and "n" in v)
    can = (f"It can start an automation on {quoted(when[:3])}. " if when else "") + (f"It can run steps like {quoted(do[:3])}." if do else "")
    lead = f"Telos is your {name} AI employee. " + (f"Tell it what should happen when {name} reports \u201c{when[0]}\u201d, and it builds the automation for you." if when else f"Tell it when to run \u201c{do[0]}\u201d, and it builds the automation for you." if do else "Describe a job in your own words, and it builds the automation for you.")
    desc = f"Telos is an AI employee for {name}. " + (f"It works with {n} {name} triggers and actions, and builds automations from a chat message." if n > 1 else "Describe a job in chat, and it builds the automation for you.")
    faqs = [(f"What is {an(name)} {name} AI employee?", f"It\u2019s an AI assistant that does work with {name} for you. You describe the job in chat, and Telos builds an automation, tests it with you and runs it."),
            (f"What can Telos do with {name}?", (can or f"It uses {name} as a step in an automation. Tell Telos the job, and it says what\u2019s possible before it builds anything.")),
            (f"How do I connect {name}?", f"Ask Telos for an automation that uses {name}. It asks you to connect the app while it builds. Some apps ask for a key, which you\u2019ll find in their settings."),
            *([(f"Can I ask about {name} in chat?", f"Yes, in beta. An owner or admin connects {name} under Integrations{' with a key' if a['by'] in KEYS else ''}, and then you can ask questions in any chat. Changes wait for your approval. Automations keep their own login for {name}.")] if in_chat(a) else []),
            ("Do I need to build the workflow myself?", "Telos builds it from your message. You see every step, try it out and turn it on when you\u2019re happy."),
            (f"Does the {name} integration cost extra?", COST_APP)]
    title = f"{name} AI Employee: Automate {name} by Chat" if len(name) < 17 else f"{name} AI Employee"
    h, crumb = head(f"{title} | Morning Telos" if len(title) < 46 else title, desc[:165], path, [("Home", "/"), ("Integrations", "/integrations/"), (name, path)], faqs)
    if n < 4:
        # Too little of its own to say for a search result. People reach it from the directory.
        h = h.replace("</title>", '</title>\n<meta name="robots" content="noindex, follow">', 1)
    asks = asks_list(tries, len(name))
    rows = [(app, app, step, "Step " + str(i + 1)) for i, (app, step) in enumerate(first[2])]
    who = list(FACES)[len(name) % 12]
    answer = "Here it is, in three steps. Try it once, then turn it on."
    lead_in = f"Telos builds it from one message. You connect {esc(name)}, look it over, test it and turn it on."
    need = ["A Telos account. It\u2019s free for 14 days, and you don\u2019t need a card.", f"{an(name).capitalize()} {esc(name)} account" + (" that lets you create a key." if (x.get("auth") or {}).get("by") == "key" else "."), "An owner or admin role in your Telos workspace, for the connect step."]
    return h + f'''<main id="top" class="so">
  <section class="so-app"><div class="wrap"><div>{crumb}<p class="so-mark" aria-hidden="true">{logo(name, 44)}</p><h1>{esc(name)} <span class="clay">AI employee</span></h1><p class="lead">{esc(lead)}</p>{ctas(("See all apps", "/integrations/"))}<p class="hero-note">Free for 14 days. Included in every plan.</p></div>
    <div class="scene" role="img" aria-label="{html.escape(f"Sample chat. {who} asks: {tries[0]} Telos answers: {answer}")}">{chat("", who, tries[0], answer, rows, "Turn it on", True)}{CURSOR}</div></div></section>
  <section class="sec"><div class="wrap"><h2 class="big mid">Describe it once. It keeps running.</h2><div class="bento">
    <article class="b1"><h3>{"It starts when something happens." if when else "It runs on your schedule."}</h3>{flow(first)}</article>
    <article class="b2"><h3>{"It does the next step for you." if do else "It keeps your team posted."}</h3>{flow(second)}</article>
    <article class="b3 asks"><h3>Try asking</h3><ul class="scene">{asks}</ul></article></div></div></section>
{actions_block(name)}{T.block(f"How to automate {esc(name)}", T.automate(name, who, tries[0], first, (x.get("auth") or {}).get("fields", [])), lead_in, need)}{faq(f"Questions about {esc(name)}", faqs)}
  <section class="sec"><div class="wrap"><h2 class="big mid">More {esc(a["group"].lower() if a["group"] != "AI tools" else "AI tools")} apps</h2><div class="tiles">{near_tiles(name)}</div><p class="more mid"><a href="/integrations/">See all {len(ALL)} apps</a></p></div></section>
{B.final(f"Tell Telos one job you\u2019d like {esc(name)} to do. You\u2019ll see the automation before it runs.")}{SCRIPTS}''' + B.FOOTER


# What a weekly routine does with an app that has no automation of its own to show.
ROUTINES = [("Monday catch-up", "Every Monday at 8am", "Reads what\u2019s new since Friday", "Drafts a one-page summary"), ("Friday wrap-up", "Every Friday at 4pm", "Reads what changed this week", "Drafts the note to your team"), ("Morning check", "Every weekday at 8am", "Looks for what needs you today", "Drafts the replies")]
FOLLOW_UP = ("Follow-up to Northwind", [("To", "Rosa at Northwind"), ("From", "Your own inbox"), ("Length", "Five lines, in your voice")], "Send it")


def integration(a):
    """The page of an app that works in chat. a is its entry in APPS, or in ALL when it has none there."""
    name, slug = a["name"], slug_of(a["name"])
    path = f"/integrations/{slug}/"
    full = name in SHOW
    if full:
        who, ask, answer, rows, change, auto, tries = SHOW[name]
        writes, tag, lead = bool(a["changes"]), " ".join(a["h1"]), a["lead"]
    else:
        who, ask, answer, rows, change, tries = MORE[name]
        writes, tag, lead = bool(change), f"Get more done in {name}.", f"{a['line']} Ask in chat, and approve each change before it happens."
        r = ROUTINES[len(name) % 3]
        auto = (r[0], r[1], [(name, r[2]), ("Gmail", r[3]), ("Slack", "Tells you when it\u2019s ready")])
    change = change or FOLLOW_UP
    social = name not in AI_APPS
    x = actions_of(name)
    lead = f"Meet Telos, your {name} AI employee. {lead}"
    if full:
        can = f"It can {join([c[0].lower() + c[1:] for c in a['changes']])}. Each change waits for your approval, until you choose autopilot." if writes else f"It only reads {name}. Anything it writes for you in another app waits for your approval."
        can = f"It reads {join([r[0].lower() + r[1:] if not r.startswith(('Google', 'Meta')) else r for r in a['reads']])}. " + can
    else:
        w = [n for n in x["write"]["names"] if re.search(MAKE, n, re.I)][:3]
        can = f"It can read your {name} account with actions like {quoted(x['read']['names'][:3])}. " + (f"It can also make changes like {quoted(w)}, and each one waits for your approval until you choose autopilot." if w else "Anything it writes for you in another app waits for your approval.")
    faqs = [(f"What is {an(name)} {name} AI employee?", f"It\u2019s an AI assistant that works in {name} for you. You ask in plain words, Telos reads what it needs, prepares the work and waits for your approval before it changes anything."),
            (f"How do I connect {name}?", f"Open social accounts in Telos and sign in to {name}. An owner or admin can do it in a few clicks." if social else f"Open Integrations in Telos, pick {name} and sign in. An owner or admin can do it in a few clicks." + (" Some companies ask their Microsoft admin to approve new apps first." if NAMED[name]["name"].startswith("Microsoft") or name in MICROSOFT else "")),
            (f"What can Telos do in {name}?", can),
            *(a["faqs"] if full else [("Do I need to build workflows?", "You can ask in everyday words. If you want a job to repeat, tell Telos when, and it sets that up for you.")]),
            *([] if social else [(f"Can I use {name} in Claude or ChatGPT?", f"Yes. Add Telos to Claude or ChatGPT as a connector, and you can ask about {name} from there. Changes still wait for your approval in Telos.")]),
            (f"Does the {name} integration cost extra?", COST_APP),
            ("Can I disconnect it later?", f"Yes, at any time in Telos. You can also remove Telos\u2019s access from your {name} account.")]
    title = f"{name} AI Employee: Automate {name} by Chat" if len(name) < 17 else f"{name} AI Employee"
    desc = f"Telos is an AI employee for {name}. {a['lead'] if full else a['line']}"
    if len(desc) < 110:
        desc += " Ask in chat, approve the work and move on. Free for 14 days."
    h, crumb = head(f"{title} | Morning Telos" if len(title) < 46 else title, desc if len(desc) <= 165 else desc[:desc.rindex(".", 0, 165) + 1], path, [("Home", "/"), ("Integrations", "/integrations/"), (name, path)], faqs)
    telos = '<img class="face" src="/img/telos.webp" alt="" width="26" height="26" loading="lazy">'
    asks = asks_list(tries, len(name))
    chips = lambda items: "".join(f"<li>{TICK}{esc(i)}</li>" for i in items)
    boss = list(FACES)[(FACES[who] + 2) % 12]
    steps = T.start(name, [] if social else x["read"]["names"][:1], [] if social else [n for n in x["write"]["names"] if re.search(MAKE, n, re.I)][:1]) + [
        T.ask_step("Ask your first question", who, ask, f"Start with something you already know the answer to. It\u2019s the quickest way to see how well Telos reads {esc(name)}.", f"Telos answers in the chat, with the {name} records it used listed under it.", "If the answer looks thin, add a date, a name or a number. \u201cThis week\u201d gets a better answer than \u201clately\u201d."),
        T.approve_step(name if writes else "Gmail", boss, change[0], change[1]),
        T.repeat_step(name, auto[0], auto[1][0].lower() + auto[1][1:])]
    need = ["A Telos account. It\u2019s free for 14 days, and you don\u2019t need a card.", f"{an(name).capitalize()} {esc(name)} account you can sign in to.", "An owner or admin role in your Telos workspace, for the first two steps."]
    # Social accounts have no action list, so what Telos does with them is said here.
    does = f'<article class="b5 can"><div><h3>It can read</h3><ul>{chips(["Your posts", "How each one did", "The ideas you share"])}</ul></div><div><h3>It can do</h3><ul>{chips(["Write posts in your voice", "Plan the whole week", "Schedule what you approve"])}</ul></div></article>' if social else ""
    return h + f'''<main id="top" class="so">
  <section class="so-app"><div class="wrap"><div>{crumb}<p class="so-mark" aria-hidden="true">{logo(name, 44)}</p><h1>{esc(name)} <span class="clay">AI employee</span></h1><p class="lead">{esc(lead)}</p>{ctas(("See all apps", "/integrations/"))}<p class="hero-note">Free for 14 days. Included in every plan.</p></div>
    <div class="scene" role="img" aria-label="{html.escape(f"Sample chat. {who} asks: {ask} Telos answers: {answer}")}">{chat("", who, ask, answer, rows, None, True)}</div></div></section>
  <section class="sec"><div class="wrap"><h2 class="big mid">{esc(tag)}</h2><div class="bento">
    <article class="b1"><h3>{"It writes the update." if writes else "It writes the next step."} You say yes.</h3>{approve(name, change, logo(name, 28) if writes else telos)}</article>
    <article class="b2"><h3>It runs while you do other work.</h3>{flow(auto)}</article>
    <article class="b3 asks"><h3>Try asking</h3><ul class="scene">{asks}</ul></article>{does}</div></div></section>
{T.block(f"How to set up your {esc(name)} AI employee", steps, "Five steps, from an empty account to a job that runs by itself. The first two happen once.", need)}{actions_block(name)}{guides_block(name)}{"" if social else ai_block(name)}{jobs(f"Good first jobs for {esc(name)}", a["jobs"] if full else GROUP_JOBS.get(a["group"], OTHER_JOBS), app=name if full else None)}{CONTROL}{faq(f"Questions about {esc(name)}", faqs)}
{P.links(name)}  <section class="sec"><div class="wrap"><h2 class="big mid">Works well with</h2><div class="tiles">{near_tiles(name)}</div><p class="more mid"><a href="/integrations/">See all {len(ALL)} apps</a></p></div></section>
{B.final(f"Connect {esc(name)} and ask one question. You&rsquo;ll see what it can do right away.")}{SCRIPTS}''' + B.FOOTER


KEYS = {"key": ["API key"], "bearer": ["Access token"], "basic": ["Username", "Password"]}
# Words that make an action's name read badly as a sentence.
ODD = re.compile(r"\b(by|for|from|with|and|or|to|in|of|on|via|me|misc|ping|v\d+|bulk|batch|info|information|details?|data|status|usage|history|health|metadata|content|test|all)\b", re.I)


def say(n):
    """An action's name as something a person would ask for, like "Create a deal". None when it doesn't read well."""
    m = re.fullmatch(r"(Create|Add|Update|Send|Get|List|Find|Search|Retrieve) (?:an? |the )?([A-Za-z]+(?: [A-Za-z]+)?)", n)
    if not m or ODD.search(m[2]):
        return None
    verb, what = m[1], " ".join(w if w[1:] != w[1:].lower() or len(w) < 2 else w.lower() for w in m[2].split())
    many = what.endswith("s") and not what.endswith(("ss", "us", "is"))
    one = f'{"an" if re.match(r"(?!uni|use|usa|eu|one)[aeiou]", what, re.I) or re.match(r"[FHLMNRSX][A-Z]", what) else "a"} {what}'
    if verb in ("Create", "Add", "Update", "Send"):
        return f"{verb} {what if many else one}"
    return f"Show me the {what}" if many else None if verb in ("List", "Search") else f"Look up {one}"


def beta_app(a):
    """The page of an app from scripts/fetch_catalog.mjs: in beta in chat, or waiting for a sign-in of ours."""
    name, path, x = a["name"], f"/integrations/{slug_of(a['name'])}/", BETA[a["kit"]]
    reads, writes, by, ours = x["read"]["names"], x["write"]["names"], a["by"], ASK_US(a)
    makes = [n for n in writes if re.search(MAKE, n, re.I)] or writes
    n = x["read"]["n"] + x["write"]["n"]
    can = (f"It can look things up with actions like {quoted(reads[:3])}. " if reads else "") + (f"It can also prepare changes like {quoted(makes[:3])}, and each one waits for your approval." if writes and reads else f"It can prepare changes like {quoted(makes[:3])}, and each one waits for your approval." if writes else "")
    first = reads[0] if reads else None
    tell = (f"It looks things up with steps like \u201c{first}\u201d" if first else "") + (", and " if first and makes else "") + (f"{'it' if first else 'It'} gets changes like \u201c{makes[0]}\u201d ready for you to approve" if makes else "")
    tell = f"{tell}." if tell else "Ask what it can do, and it tells you what\u2019s possible."
    lead = f"Telos can work in {name} once we\u2019ve set up the sign-in. {tell}" if ours else f"Connect {name} and ask in plain words. {tell}"
    signs = (f"We have to set up a sign-in for {name} first. Email us, and we\u2019ll tell you when it\u2019s ready." if ours else
             f"Open Integrations in Telos, pick {name} and paste {'your username and password' if by == 'basic' else 'a key'}. You\u2019ll usually find {'them' if by == 'basic' else 'it'} in {name}\u2019s own settings. An owner or admin does this once." if by in KEYS else
             f"Open Integrations in Telos, pick {name} and sign in on its own page. An owner or admin does this once.")
    faqs = [(f"What can Telos do in {name}?", can or "Ask Telos in chat, and it lists what it can do before it starts."), (f"How do I connect {name}?", signs),
            *([] if ours else [("What does beta mean here?", f"We haven\u2019t tried every {name} step ourselves yet. It works in chat today, and every change waits for your approval, even if you use autopilot for other work.")]),
            *([(f"Where does my {name} {'password' if by == 'basic' else 'key'} go?", f"You paste it on a secure page run by Composio, the service that holds app logins for us. Telos uses the connection and never sees the {'password' if by == 'basic' else 'key'} itself. You can disconnect it at any time.")] if by in KEYS else []),
            ("Can Telos delete things or spend money?", f"Those stay in {name} itself. Telos refuses actions that delete, pay, trade or change who has access."),
            (f"Does the {name} integration cost extra?", COST_APP)]
    title = f"{name} AI Employee: Automate {name} by Chat" if len(name) < 17 else f"{name} AI Employee"
    desc = f"Telos is an AI employee for {name}. " + (f"It works with {n} {name} actions in chat, and asks before it changes anything." if n > 1 else "Ask in chat, and approve each change before it happens.")
    h, crumb = head(f"{title} | Morning Telos" if len(title) < 46 else title, desc[:165], path, [("Home", "/"), ("Integrations", "/integrations/"), (name, path)], faqs)
    if ours or len(reads) < 3 or len(writes) < 3 or len(reads) + len(writes) < 15:
        # Too little of its own to say for a search result, or not ready to connect. People reach it from the directory.
        h = h.replace("</title>", '</title>\n<meta name="robots" content="noindex, follow">', 1)
    top = f'<p class="so-mark" aria-hidden="true">{logo(name, 44)}</p><h1>{esc(name)} <span class="clay">AI employee</span></h1><p class="lead">{esc(lead)}</p>'
    more = f'''  <section class="sec"><div class="wrap"><h2 class="big mid">More {esc(a["group"].lower() if a["group"] not in ("AI tools", "More apps") else a["group"]).replace("crm", "CRM").replace("More More apps", "More")} apps</h2><div class="tiles">{near_tiles(name)}</div><p class="more mid"><a href="/integrations/">See all {len(ALL):,} apps</a></p></div></section>
'''.replace("More More apps apps", "More apps").replace("AI tools apps", "AI tools")
    if ours:
        mail = f"mailto:meet@morningtelos.com?subject={urllib.parse.quote(f'Please set up {name}')}"
        return h + f'''<main id="top" class="so">
  <section class="so-app one"><div class="wrap"><div>{crumb}{top}<div class="hero-ctas"><a class="btn btn-dark btn-lg" href="{mail}">Ask us for {esc(name)}</a><a class="btn btn-ghost btn-lg" href="/integrations/">See all apps</a></div><p class="hero-note">Needs a sign-in we set up first.</p></div></div></section>
{actions_block(name, f"What Telos could do in {esc(name)}")}{faq(f"Questions about {esc(name)}", faqs)}
{more}{B.final("Start with the apps that connect today, and we&rsquo;ll let you know when this one is ready.")}{SCRIPTS}''' + B.FOOTER
    asks = [f"{s} in {name}." for s in dict.fromkeys(filter(None, map(say, reads[:20])))][:2] + [f"{s} in {name}." for s in dict.fromkeys(filter(None, map(say, makes[:20])))][:1]
    asks = (asks + [f"Use \u201c{r}\u201d in {name} and sum up what you find." for r in reads[:2]] + [f"What can you do in {name}?", f"How could {name} save me time this week?", f"Which of my other apps work well with {name}?"])[:3]
    who = list(FACES)[len(name) % 12]
    rows = ([(name, reads[0], "Looked up just now", "Read")] if reads else []) + ([(name, makes[0], "Ready when you are", "Waiting for your OK")] if makes else [])
    answer = "On it. I\u2019ll look things up first, and I\u2019ll ask before I change anything."
    r = ROUTINES[len(name) % 3]
    auto = (r[0], r[1], [(name, f"Uses \u201c{first}\u201d" if first else r[2]), ("Gmail", r[3]), ("Slack", "Tells you when it\u2019s ready")])
    change = (say(makes[0]) or makes[0], [("App", name), ("Step", makes[0]), ("Runs", "Once, after you say yes")], "Approve") if makes else FOLLOW_UP
    mark = logo(name, 28) if makes else '<img class="face" src="/img/telos.webp" alt="" width="26" height="26" loading="lazy">'
    steps = T.start(name, reads[:1], makes[:1])
    if by in KEYS:
        word = "username and password" if by == "basic" else KEYS[by][0]
        steps[0]["see"] = f"A secure page opens and asks for your {name} {word}."
        steps[1] = T.step(f"Paste your {name} {word}", f"{esc(name)} uses {'these' if by == 'basic' else 'a key'} to let other tools in. {'' if by == 'basic' else 'Think of it as a spare key you cut for Telos, one you can take back whenever you like.'}".strip(),
                          [f"Sign in to {esc(name)} and open its settings.", *([] if by == "basic" else ["Look for a page called API, Developers or Integrations.", "Create a key and copy it straight away. Many apps only show it once."]), "Paste it on the secure page, then press <b>Connect</b>."],
                          T.key_form(name, KEYS[by]), f"You\u2019re back in Telos, and {name} shows as connected.", "If it doesn\u2019t work, copy it again. A missing last letter or an extra space is the usual reason. Some apps also keep keys for paid plans.")
    steps += [T.ask_step("Ask your first question", who, asks[0], "Start with something you already know the answer to. It\u2019s the quickest way to see how well it works for you.", f"Telos answers in the chat with what it found in {name}.", "If the answer looks thin, add a date, a name or a number.")]
    if makes:
        steps.append(T.approve_step(name, list(FACES)[(FACES[who] + 2) % 12], change[0], change[1]))
    need = ["A Telos account. It\u2019s free for 14 days, and you don\u2019t need a card.", f"{an(name).capitalize()} {esc(name)} account" + (" that lets you create a key." if by in ("key", "bearer") else "."), "An owner or admin role in your Telos workspace, for the first two steps."]
    return h + f'''<main id="top" class="so">
  <section class="so-app"><div class="wrap"><div>{crumb}{top}{ctas(("See all apps", "/integrations/"))}<p class="hero-note"><span class="so-tag warm">Beta</span> Free for 14 days. Included in every plan.</p></div>
    <div class="scene" role="img" aria-label="{html.escape(f"Sample chat. {who} asks: {asks[0]} Telos answers: {answer}")}">{chat("", who, asks[0], answer, rows, None, True)}</div></div></section>
{actions_block(name)}  <section class="sec"><div class="wrap"><h2 class="big mid">Ask once, or put it on repeat</h2><div class="bento">
    <article class="b1"><h3>{"It gets the change ready." if makes else "It writes the next step."} You say yes.</h3>{approve(name, change, mark)}</article>
    <article class="b2"><h3>It runs while you do other work.</h3>{flow(auto)}</article>
    <article class="b3 asks"><h3>Try asking</h3><ul class="scene">{asks_list(asks, len(name))}</ul></article></div></div></section>
{T.block(f"How to connect {esc(name)} to Telos", steps, "You connect it once. After that, anyone on your team can ask.", need)}{faq(f"Questions about {esc(name)}", faqs)}
{more}{B.final(f"Connect {esc(name)} and ask one question. You&rsquo;ll see what it can do right away.")}{SCRIPTS}''' + B.FOOTER


def join(items):
    return items[0] if len(items) == 1 else ", ".join(items[:-1]) + " and " + items[-1]


def built():
    out = {"solutions": solutions(), "integrations": integrations()}
    for kind, items in (("team", TEAMS), ("industry", INDUSTRIES), ("size", SIZES)):
        out |= {f"solutions/{p['slug']}": page(p, kind) for p in items}
    pages = {f"integrations/{slug_of(a['name'])}": beta_app(a) if a.get("beta") else integration(BY_APP.get(a["name"], a)) if a["chat"] else auto_app(a) for a in ALL}
    assert len(pages) == len(ALL), "two apps share an address"
    return out | pages | P.built()


import steps as T  # noqa: E402  (it draws with the helpers above)
import build_pairs as P  # noqa: E402  (so does this)

if __name__ == "__main__":
    out = built()
    for path, text in out.items():
        assert "—" not in text[text.index("<main"):text.index("</main>")], f"{path} has a long dash"
        f = B.ROOT / path / "index.html"
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_text(text)
    sitemap([f"{U.SITE}/{p}/" for p, text in out.items() if 'content="noindex' not in text])
    print("wrote", len(out), "pages")
