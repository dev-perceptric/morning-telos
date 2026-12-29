#!/usr/bin/env python3
"""Builds the website's top menu and writes it into every page, with the homepage's footer, so they all stay the same.
The jobs come from scripts/use_cases/, and the industries' icons from the menu already in site/index.html.
The departments' drawings go to site/img/menu. Run it after adding jobs: the menu says how many
there are. Usage: python3 scripts/build_menu.py"""
import html
import pathlib
import re
import subprocess
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import build_use_case as U  # noqa: E402

ROOT = pathlib.Path(__file__).resolve().parent.parent
SITE = ROOT / "site"
APP = "https://chat.morningtelos.com/"
esc = html.escape
# The menu in a page, from <header class="nav"> to its end. Rejects <header class="post">.
# https://regex101.com/?flavor=python&regex=%3Cheader%20class%3D%22nav%22.%2A%3F%3C%2Fheader%3E&flags=s&testString=%3Cheader%20class%3D%22nav%22%20id%3D%22nav%22%3Ehi%3C%2Fheader%3E
HEADER = re.compile(r'<header class="nav".*?</header>', re.S)
# The footer. https://regex101.com/?flavor=python&regex=%3Cfooter%3E.%2A%3F%3C%2Ffooter%3E&flags=s&testString=%3Cfooter%3Ehi%3C%2Ffooter%3E
FOOTER = re.compile(r"<footer>.*?</footer>", re.S)

TEAM = [
    ("Alexander the Emperor", "Chief of staff", "ai-chief-of-staff"), ("Midas the Merchant", "Sales", "ai-sales-rep"),
    ("Irene the Peacemaker", "Customer support", "ai-customer-support"), ("Cleo the Timekeeper", "Scheduling", "ai-scheduling-assistant"),
    ("Cyrus the Messenger", "Email marketing", "ai-email-marketing"), ("Leo the Storyteller", "Social media", "ai-social-media-manager"),
    ("Theseus the Librarian", "SEO", "ai-seo-specialist"), ("Archon the Connector", "Automations", "ai-automation-builder"),
]
# What each department's line promises is a job on its page.
DEPTS = {
    "sales": "Every call, already briefed", "marketing": "A week of posts, planned", "finance": "Late invoices chased kindly",
    "customer-success": "Replies ready for your OK", "engineering": "The standup page, ready early", "operations": "Your day in one short brief",
}
POPULAR = ["chase-overdue-invoices", "sort-the-inbox-every-morning", "brief-me-before-every-call", "plan-a-week-of-posts"]
INDUSTRIES = [
    ("Dental & medical clinics", "Your front desk, with backup", "clinics"), ("Home services", "Every lead answered while you work", "home-services"),
    ("Real estate", "Never let a buyer go cold", "real-estate"), ("Law firms", "More consultations, less admin", "law-firms"),
    ("E-commerce", "Support that answers while you ship", "ecommerce"), ("Accounting firms", "Stop chasing documents", "accounting"),
    ("Fitness studios & gyms", "More members, less front desk", "fitness"), ("Logistics & distribution", "An inbox that keeps up with freight", "logistics"),
    ("Marketing agencies", "More clients, same team", "agencies"), ("SaaS & startups", "Run lean, grow like a big team", "saas"),
    ("Insurance agencies", "Quotes out fast, renewals on time", "insurance"), ("Recruiting & staffing", "Fill roles faster, answer everyone", "recruiting"),
]

ICONS = dict(re.findall(r'href="/solutions/([a-z-]+)/">(<svg class="dd-ic".*?</svg>)', (SITE / "index.html").read_text(), re.S))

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
    """The departments' drawings, still, from the same code as the moving ones (web/src/lib/figures/pages.ts)."""
    import json
    (SITE / "img/menu").mkdir(exist_ok=True)
    wanted = [[k, U.DEPTS[k]["figure"]] for k in DEPTS]
    subprocess.run(["node", "--no-warnings", "--input-type=module", "-e", DRAW, json.dumps(wanted)], cwd=ROOT, check=True)


def face(name, size):
    return f'<img class="dd-face" src="/img/team/{name.split()[0].lower()}-face.webp" alt="" width="{size}" height="{size}" loading="lazy">'


def item(url, pic, name, line, cls="dd-item"):
    return f'<a class="{cls}" href="{url}">{pic}<span class="dd-tx"><b>{esc(name)}</b><small>{esc(line)}</small></span></a>'


def pic(key, size):
    return f'<img class="dd-draw" src="/img/menu/{key}.svg" alt="" width="{size}" height="{size}" loading="lazy">'


def drop(label, cls, inside):
    return f'<div class="dd"><button class="dd-btn" type="button" aria-expanded="false">{label} <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5l3 3 3-3"/></svg></button><div class="dd-panel {cls}">{inside}</div></div>'


def menu():
    count = len(U.PAGES)
    team = "".join(item(f"/ai-employees/{s}/", face(n, 40), n, role) for n, role, s in TEAM)
    slack = f'''<a class="dd-slack" href="{APP}#signup"><small class="dd-h">Talk to them in Slack</small><span class="sl" aria-hidden="true"><span class="sl-top"><img src="/img/apps/slack.svg" alt="" width="18" height="18" loading="lazy">Slack</span><span class="sl-me"><i>@Morning Telos</i> who still owes us money?</span><span class="sl-it">{face("Midas", 26)}<span><b>Midas</b>Two people. I drafted a reminder for each one.</span></span><span class="sl-ok">2 waiting for your OK</span></span><span class="dd-go">Put your team in Slack <span class="arr">→</span></span></a>'''
    depts = "".join(item(f"/use-cases/{k}/", pic(k, 56), U.DEPTS[k]["name"], line, "dd-item dd-dept") for k, line in DEPTS.items())
    popular = "".join(f'<a class="dd-job" href="/use-cases/{s}/"><span>{esc(U.BY_SLUG[s]["name"])}</span>{U.mini(U.BY_SLUG[s]["apps"][:2]).replace("uc-mini", "dd-apps")}</a>' for s in POPULAR)
    trades = "".join(item(f"/solutions/{s}/", ICONS[s], n, line) for n, line, s in INDUSTRIES)
    nav = (drop("AI team", "split", f'<div><small class="dd-h">Meet the team</small><div class="dd-grid">{team}</div></div>{slack}')
           + drop("Use cases", "split", f'<div><small class="dd-h">By department</small><div class="dd-grid">{depts}</div></div><div class="dd-side"><small class="dd-h">Popular jobs</small>{popular}<a class="dd-browse" href="/use-cases/"><b>Browse all {count} jobs <span class="arr">→</span></b><small>Try any of them free</small></a></div>')
           + drop("Industries", "", f'<div class="dd-grid three">{trades}</div><a class="dd-all" href="/#services">Don\'t see your industry? Let\'s talk →</a>')
           + '<a href="/pricing/">Pricing</a><a href="/blog/">Blog</a><a href="/#how">How it works</a>')
    fold = lambda label, inside, on="": f'<details{on}><summary>{label}</summary>{inside}</details>'
    mi = lambda url, pic_, name: f'<a class="mi" href="{url}">{pic_}<span>{esc(name)}</span></a>'
    phone = (fold("AI team", "".join(mi(f"/ai-employees/{s}/", face(n, 30), n) for n, _, s in TEAM))
             + fold("Use cases", "".join(mi(f"/use-cases/{k}/", pic(k, 34), U.DEPTS[k]["name"]) for k in DEPTS) + f'<a class="mi all" href="/use-cases/">Browse all {count} jobs →</a>', " open")
             + fold("Industries", "".join(mi(f"/solutions/{s}/", ICONS[s], n) for n, _, s in INDUSTRIES))
             + f'<a href="/pricing/">Pricing</a><a href="/blog/">Blog</a><a href="/#how">How it works</a><a href="{APP}">Log in</a><a class="btn btn-dark" href="{APP}#signup">Start free trial</a>')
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
