#!/usr/bin/env python3
"""Builds the website's top menu and writes it into every page, with the homepage's footer, so they all stay the same.
The jobs come from scripts/use_cases/, and the solutions and integrations from scripts/pages/. The drawings go to site/img/menu. Run it after adding jobs: the menu says how many
there are. Usage: python3 scripts/build_menu.py"""
import html
import pathlib
import re
import subprocess
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import build_solutions as S  # noqa: E402
import build_use_case as U  # noqa: E402
from agents import JOBS  # noqa: E402
from pages.icons import icon  # noqa: E402

ROOT = pathlib.Path(__file__).resolve().parent.parent
SITE = ROOT / "site"
APP = "https://chat.morningtelos.com/"
esc = html.escape
# The menu in a page, from <header class="nav"> to its end. Rejects <header class="post">.
# https://regex101.com/?flavor=python&regex=%3Cheader%20class%3D%22nav%22.%2A%3F%3C%2Fheader%3E&flags=s&testString=%3Cheader%20class%3D%22nav%22%20id%3D%22nav%22%3Ehi%3C%2Fheader%3E
HEADER = re.compile(r'<header class="nav".*?</header>', re.S)
# The footer. https://regex101.com/?flavor=python&regex=%3Cfooter%3E.%2A%3F%3C%2Ffooter%3E&flags=s&testString=%3Cfooter%3Ehi%3C%2Ffooter%3E
FOOTER = re.compile(r"<footer>.*?</footer>", re.S)

READ = [("Blog", "/blog/"), ("Comparisons", "/blog/category/comparisons/"), ("Best tools", "/blog/category/best-tools/"), ("Templates", "/blog/category/templates/"), ("How-to articles", "/blog/category/how-to-automate/")]
LEARN = [("How it works", "/#how"), ("Use-case library", "/use-cases/"), ("How-to guides", "/how-to/"), ("Use Telos in Claude", "/how-to/use-telos-in-claude/"), ("Use Telos in ChatGPT", "/how-to/use-telos-in-chatgpt/"), ("What Telos does", "/ai-employees/"), ("All solutions", "/solutions/")]
HELP = [("Common questions", "/#faq"), ("Book a demo", "/book/"), ("Contact us", "mailto:meet@morningtelos.com"), ("Privacy", "/privacy/")]

DRAW = """
import { drawAny } from './web/src/lib/figures/pages.ts';
import { writeFileSync } from 'node:fs';
const LOOK = { solid: 'fill="#fff"', inner: 'fill="none" stroke="#c9c2bc"', line: 'fill="none"', trail: 'fill="none" stroke="#b9b0aa" stroke-dasharray="1 9"', accent: 'fill="#fcefe9" stroke="#d97757"',
  accentLine: 'fill="none" stroke="#d97757"', glow: 'fill="#fcefe9" stroke="none"', wide: 'fill="none" stroke-width="7"', wideAccent: 'fill="none" stroke="#d97757" stroke-width="7"', fill: 'fill="#fff" stroke="none"' };
const short = (d) => d.replace(/-?\\d+\\.\\d+/g, (n) => String(Math.round(Number(n))));
for (const [key, name] of JSON.parse(process.argv[1])) {
  const shapes = drawAny(name), n = shapes.flatMap((s) => (s.d.match(/-?\\d+(?:\\.\\d+)?/g) ?? []).map(Number));
  const xs = n.filter((_, i) => i % 2 === 0), ys = n.filter((_, i) => i % 2 === 1), side = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) + 16;
  const mid = (v) => (Math.max(...v) + Math.min(...v)) / 2 - side / 2;
  const body = shapes.map((s) => `<path d="${short(s.d)}" ${LOOK[s.look]}${s.opacity === undefined ? '' : ` opacity="${s.opacity}"`}/>`).join('');
  writeFileSync(`site/img/menu/${key}.svg`, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${[mid(xs), mid(ys), side, side].map(Math.round).join(' ')}" stroke="#2e2926" stroke-width="7" stroke-linejoin="round" stroke-linecap="round">${body}</svg>\\n`);
}
"""


def draw():
    """The menu's drawings, still, from the same code as the moving ones (web/src/lib/figures/pages.ts)."""
    import json
    (SITE / "img/menu").mkdir(exist_ok=True)
    wanted = [[k, U.DEPTS[k]["figure"]] for k in U.DEPTS] + [[f"job-{k}", art] for k, _, _, _, art, _ in JOBS]
    subprocess.run(["node", "--no-warnings", "--input-type=module", "-e", DRAW, json.dumps(wanted)], cwd=ROOT, check=True)


def item(url, pic, name, line, cls="dd-item"):
    return f'<a class="{cls}" href="{url}">{pic}<span class="dd-tx"><b>{esc(name)}</b><small>{esc(line)}</small></span></a>'


def pic(key, size):
    return f'<img class="dd-draw" src="/img/menu/{key}.svg" alt="" width="{size}" height="{size}" loading="lazy">'


def drop(label, cls, inside):
    return f'<div class="dd"><button class="dd-btn" type="button" aria-expanded="false">{label} <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5l3 3 3-3"/></svg></button><div class="dd-panel {cls}">{inside}</div></div>'


def menu():
    count = len(U.PAGES)
    jobs = "".join(item(f"/ai-employees/{s}/", pic(f"job-{k}", 44), n, short) for k, n, _, s, _, short in JOBS)
    slack = f'''<a class="dd-slack" href="{APP}#signup"><small class="dd-h">Works in Slack too</small><span class="sl" aria-hidden="true"><span class="sl-top"><img src="/img/apps/slack.svg" alt="" width="18" height="18" loading="lazy">Slack</span><span class="sl-me"><i>@Morning Telos</i> what did we earn this week?</span><span class="sl-it"><img class="dd-face" src="/img/telos.webp" alt="" width="26" height="26" loading="lazy"><span><b>Telos</b>Two people. I drafted a reminder for each one.</span></span><span class="sl-ok">2 waiting for your approval</span></span><span class="dd-go">Try it free <span class="arr">→</span></span></a>'''
    teams = "".join(item(f"/solutions/{p['slug']}/", pic(p["slug"], 52), p["name"], p["short"], "dd-item dd-dept") for p in S.TEAMS)
    pills = lambda head, items: f'<div><small class="dd-h">{head}</small><div class="dd-pills">' + "".join(f'<a href="/solutions/{s}/">{icon(s)}{esc(n)}</a>' for s, n in items) + "</div></div>"
    named = lambda items: [(p["slug"], p["name"]) for p in items]
    local = [(s, n) for s, n, _ in S.LOCAL]
    solutions = f'''<div class="dd-in"><small class="dd-h">Telos for your team</small><div class="dd-grid trio">{teams}</div>
      <div class="dd-by">{pills("By industry", named(S.INDUSTRIES))}<div class="dd-two">{pills("By company size", named(S.SIZES))}{pills("Local business", local)}</div></div>
      <div class="dd-more"><a href="/use-cases/"><span><b>Browse all {count} jobs</b><small>Try any of them free</small></span><span class="arr">→</span></a><a href="/solutions/"><span><b>See every solution</b><small>Teams, industries and sizes</small></span><span class="arr">→</span></a></div></div>'''
    column = lambda head, links: f'<div class="dd-col"><small class="dd-h">{head}</small>' + "".join(f'<a href="{u}">{n}</a>' for n, u in links) + "</div>"
    apps = "".join(f'<div class="dd-col"><small class="dd-h">{g}</small>' + "".join(f'<a class="dd-app" href="/integrations/{S.slug_of(a["name"])}/">{S.logo(a["name"], 20)}{a["name"]}</a>' for a in [a for a in S.APPS if a["group"] == g][:6]) + "</div>" for g in S.GROUPS)
    reach = "".join(f"<span>{S.reach_mark(k, 20)}{n}</span>" for k, n, _ in S.REACH)
    resources = f'''<div class="dd-in"><div class="dd-res">{column("Read", READ)}{column("Learn", LEARN)}{column("Help", HELP)}<a class="dd-feat" href="/integrations/"><span class="dd-wall" aria-hidden="true">{"".join(f"<i>{U.logo(n, 24)}</i>" for n in ["Slack", "Gmail", "HubSpot", "Notion", "QuickBooks", "Salesforce", "Linear", "Zoom"])}</span><b>One assistant. All your apps.</b><small>See what Telos can do in each one <span class="arr">→</span></small></a></div>
      <div class="dd-int"><div class="dd-int-h"><b>Integrations</b><a href="/integrations/">See all {len(S.ALL)} apps <span class="arr">→</span></a><form action="/integrations/#apps" role="search"><input type="search" name="q" placeholder="Search {len(S.ALL)} apps" aria-label="Search the apps"></form></div>
      <a class="dd-reach" href="/integrations/#reach"><small>Reach Telos in</small>{reach}</a><div class="dd-apps6">{apps}</div></div></div>'''
    nav = (drop("What Telos does", "split", f'<div><small class="dd-h">One assistant, every job</small><div class="dd-grid">{jobs}</div></div>{slack}')
           + drop("Solutions", "wide", solutions) + drop("Resources", "wide", resources)
           + '<a href="/pricing/">Pricing</a><a href="/book/">Book a demo</a>')
    fold = lambda label, inside, on="": f'<details{on}><summary>{label}</summary>{inside}</details>'
    mi = lambda url, pic_, name: f'<a class="mi" href="{url}">{pic_}<span>{esc(name)}</span></a>'
    phone = (fold("What Telos does", "".join(mi(f"/ai-employees/{s}/", pic(f"job-{k}", 34), n) for k, n, _, s, _, _ in JOBS) + '<a class="mi all" href="/ai-employees/">See it all in one place →</a>')
             + fold("Solutions", "".join(mi(f"/solutions/{p['slug']}/", pic(p["slug"], 34), p["name"]) for p in S.TEAMS) + '<a class="mi all" href="/solutions/">See every solution →</a>', " open")
             + fold("Industries", "".join(mi(f"/solutions/{s}/", icon(s), n) for s, n in named(S.INDUSTRIES) + local))
             + fold("Integrations", "".join(mi(f"/integrations/{S.slug_of(n)}/", U.logo(n, 26), n) for n in ["Slack", "Gmail", "Outlook", "HubSpot", "Salesforce", "Notion", "QuickBooks"]) + '<a class="mi all" href="/integrations/">See all integrations →</a>')
             + fold("Resources", "".join(f'<a class="mi" href="{u}">{n}</a>' for n, u in READ[:3] + LEARN[:3] + HELP[:2]))
             + f'<a href="/pricing/">Pricing</a><a href="/book/">Book a demo</a><a href="{APP}">Log in</a><a class="btn btn-dark" href="{APP}#signup">Start free</a>')
    return nav, phone


def header(old):
    """The page's own header with the new menu in it. The logo and the buttons stay."""
    nav, phone = menu()
    links = '<nav class="nav-links" aria-label="Main">'
    a, b = old.index(links) + len(links), old.index("</nav>")
    m, e = old.index('<div class="mnav"'), old.rindex("</div>\n</header>") if "</div>\n</header>" in old else old.rindex("</header>")
    new = old[:a] + "\n      " + nav + "\n    " + old[b:m]
    new = re.sub(r'(<div class="nav-cta">\s*)(?:<a class="nav-in".*?</a>\s*)?', lambda k: f'{k[1]}<a class="nav-in" href="{APP}">Log in</a>\n      ', new, count=1)
    return new + f'<div class="mnav" aria-hidden="true"><div class="mnav-in">{phone}</div></div>\n  ' + old[e:]


if __name__ == "__main__":
    draw()
    home = (SITE / "index.html").read_text()
    now, foot = header(HEADER.search(home)[0]), FOOTER.search(home)[0]
    n = 0
    for f in sorted(SITE.rglob("*.html")):
        text = f.read_text()
        if f.is_relative_to(SITE / "demo") or not HEADER.search(text):
            continue
        f.write_text(FOOTER.sub(lambda _: foot, HEADER.sub(lambda _: now, text, count=1), count=1))
        n += 1
    print("wrote the menu on", n, "pages")
