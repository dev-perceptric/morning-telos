#!/usr/bin/env python3
"""Builds the use case pages at site/use-cases/<slug>/: one job Telos does, with a sample result people can try.
Also builds the library at site/use-cases/ and a page per department. Every job is one entry in scripts/use_cases/.
Uses the shared parts in build_service.py, the app logos in site/img/apps and the
drawings in site/assets/figures.js (scripts/build_figures.mjs). Usage: python3 scripts/build_use_case.py"""
import html
import json
import pathlib
import re
import sys
import urllib.parse

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import build_service as B  # noqa: E402
from agents import JOBS  # noqa: E402
from use_cases import DEPTS, PAGES  # noqa: E402

APP = "https://chat.morningtelos.com/"
# The app types in at most this much of a link's message (ASK_MAX in web/src/lib/emailLinks.ts).
ASK_MAX = 500
# Words to fill in, like [3 days]. Rejects "[]" and "[a [b]]".
# https://regex101.com/?flavor=python&regex=%5C%5B%28%5B%5E%5C%5B%5C%5D%5D%2B%29%5C%5D&testString=after%20%5B3%20days%5D
FILL = re.compile(r"\[([^\[\]]+)\]")
# An app to pick, like {Pipedrive|HubSpot}. The first one is chosen. Rejects "{}" and "{a b".
# https://regex101.com/?flavor=python&regex=%5C%7B%28%5B%5E%7B%7D%5D%2B%29%5C%7D&testString=quotes%20in%20%7BPipedrive%7CHubSpot%7D
PICK = re.compile(r"\{([^{}]+)\}")
esc = html.escape

# Every app people can connect today, and its logo in site/img/apps.
LOGO = {
    "Gmail": "gmail", "Outlook": "outlook", "Google Calendar": "googlecalendar", "Calendly": "calendly", "Zoom": "zoom",
    "HubSpot": "hubspot", "Pipedrive": "pipedrive", "Salesforce": "salesforce", "QuickBooks": "quickbooks",
    "Google Sheets": "googlesheets", "Slack": "slack", "Zendesk": "zendesk", "Notion": "notion", "Google Drive": "googledrive",
    "Asana": "asana", "Trello": "trello", "Linear": "linear", "Meta Ads": "metaads", "Google Ads": "googleads",
    "Facebook": "facebook", "Instagram": "instagram", "LinkedIn": "linkedin", "TikTok": "tiktok",
}
# The apps that go with each kind of job (the keys of JOBS in agents.py). A page may only ask for these.
CAN_USE = {
    "sales": ["Gmail", "Outlook", "Google Calendar", "Calendly", "HubSpot", "Pipedrive", "Salesforce", "Google Sheets", "QuickBooks"],
    "support": ["Gmail", "Outlook", "Slack", "Zendesk", "Notion", "Google Drive"],
    "scheduling": ["Google Calendar", "Calendly", "Gmail", "Outlook", "Zoom", "Asana", "Trello", "Linear"],
    "email": ["Gmail", "Outlook"],
    "social": ["Instagram", "Facebook", "LinkedIn", "TikTok", "Meta Ads", "Google Ads"],
    "seo": [],
    # An automation can link any of the apps, so its pages list examples in "sees".
    "automations": [],
    # Planning reads every app and changes none of them.
    "planning": [n for n in LOGO if n not in ("Instagram", "LinkedIn", "TikTok")],
}
# Where the SEO jobs look. Nobody connects these, so they aren't in LOGO.
SEEN = {"ChatGPT": "chatgpt", "Perplexity": "perplexity", "Gemini": "gemini", "Claude": "claude", "Google": "google"}
# The name of each kind of job, and its page.
JOB = {k: (name, f"/ai-employees/{slug}/") for k, name, _, slug, *_ in JOBS}
# The drawings (web/src/lib/figures/pages.ts drawAny).
FIGURES = {
    "search", "drawer", "pen", "faders", "calendar", "plug", "gate", "stamp", "bubbles", "clock", "dominoes", "book",
    "keepsake", "table", "mailbox", "steps", "lighthouse", "plane", "sprout",
}


def logo(name, size=20):
    """An app's logo. The words beside it name the app, so screen readers skip the picture."""
    return f'<img class="app-logo" src="/img/apps/{(LOGO | SEEN)[name]}.svg" alt="" width="{size}" height="{size}" loading="lazy">'


def chips(names):
    return "".join(f"<span>{logo(n)}{esc(n)}</span>" for n in names)


def figure(name, cls=""):
    return f'<svg class="fig {cls}" data-fig="{name}" viewBox="46 37 308 246" aria-hidden="true" focusable="false"></svg>'


def scene(p):
    """Telos with the apps on tiles around it. The apps this job needs come first."""
    who = p["who"]
    mine = p["apps"] + p["sees"]
    names = (mine + [n for n in CAN_USE[who] if n not in mine])[:9]
    tiles = "".join(f'<g class="logo"><title>{esc(n)}</title><g class="tile"></g><g class="mark-on"><image href="/img/apps/{(LOGO | SEEN)[n]}.svg" x="-50" y="-50" width="100" height="100"/></g></g>' for n in names)
    return f'''<svg class="uc-scene fig-ink" data-scene="{len(mine)}" viewBox="0 0 760 450" role="img" aria-label="Telos with {esc(", ".join(names))}">
      <g class="s-back"></g><g class="s-far">{tiles}</g><g class="s-rim"></g><image class="s-statue" href="/img/telos-stand.svg" width="247" height="262"/><g class="s-socket"></g><g class="s-near"></g><g class="s-parcel"></g></svg>'''


CSS = '''
  .uc-hero { padding: 48px 0 40px; }
  .uc-hero .wrap { display: grid; grid-template-columns: 1fr 1.02fr; gap: 56px; align-items: center; }
  .uc-hero .crumb a:hover { color: var(--clay); }
  .uc-hero h1 { font-weight: 500; font-size: clamp(38px, 4.5vw, 62px); line-height: 1.06; letter-spacing: -.025em; margin: 18px 0 20px; }
  .uc-hero .lead { margin-bottom: 26px; }
  .uc-small { margin-top: 16px; font-size: 14px; color: var(--ink-3); }
  .uc-by { display: inline-flex; align-items: center; gap: 10px; padding: 5px 14px 5px 5px; border: 1px solid var(--line); border-radius: 999px; font-size: 14px; color: var(--ink-2); margin-top: 20px; }
  .uc-by img { width: 28px; height: 28px; border-radius: 50%; object-fit: cover; background: var(--ivory-3); }
  .uc-demo { border: 1px solid var(--line); border-radius: 20px; background: var(--white); box-shadow: 0 40px 80px -50px rgba(46,41,38,.5); overflow: hidden; }
  .uc-bar { display: flex; justify-content: space-between; gap: 12px; padding: 12px 18px; border-bottom: 1px solid var(--line); background: var(--ivory-2); font-size: 13px; color: var(--ink-3); }
  .uc-chat { padding: 20px 20px 22px; display: grid; gap: 14px; }
  .uc-me { justify-self: end; max-width: 80%; background: var(--ivory-2); border-radius: 16px 16px 4px 16px; padding: 10px 14px; font-size: 15px; }
  .uc-say { display: grid; grid-template-columns: 34px 1fr; gap: 12px; font-size: 15px; }
  .uc-say > img { width: 34px; height: 34px; border-radius: 50%; object-fit: cover; background: var(--ivory-3); }
  .uc-say b.who { display: block; font-weight: 600; font-size: 14px; }
  .uc-rows { list-style: none; border: 1px solid var(--line); border-radius: 12px; margin-top: 10px; overflow: hidden; }
  .uc-rows li { border-top: 1px solid var(--line); }
  .uc-rows li:first-child { border-top: 0; }
  .uc-rows button { display: grid; grid-template-columns: auto 1fr auto; gap: 2px 12px; width: 100%; text-align: left; padding: 10px 14px; font-size: 14px; }
  .uc-rows button small { color: var(--ink-3); font-size: 13px; }
  .uc-rows button em { font-style: normal; font-weight: 600; }
  .uc-rows button[aria-pressed="true"] { background: var(--clay-bg); box-shadow: inset 3px 0 0 var(--clay); }
  .uc-draft { border: 1px solid var(--clay-soft); border-radius: 12px; padding: 14px; margin-top: 10px; font-size: 14.5px; min-height: 178px; display: flex; flex-direction: column; }
  .uc-draft small { color: var(--ink-3); display: block; margin-bottom: 6px; font-size: 13px; }
  .uc-draft p { white-space: pre-line; flex: 1; }
  .uc-acts { display: flex; align-items: center; gap: 8px; margin-top: 12px; min-height: 36px; font-size: 14px; }
  .uc-acts button { padding: 7px 14px; border-radius: 999px; border: 1px solid var(--line-2); font-weight: 500; }
  .uc-acts button.yes { background: var(--ink); color: var(--white); border-color: var(--ink); }
  .uc-acts .ok { color: #2f6d3b; font-weight: 500; }
  .uc-note { font-size: 13px; color: var(--ink-3); margin-top: 12px; text-align: center; }
  .uc-sec { padding: 72px 0; }
  .uc-sec h2.big { font-size: clamp(30px, 3.4vw, 44px); margin-bottom: 14px; }
  .uc-tint { background: var(--ivory-2); }
  .uc-try { display: grid; grid-template-columns: minmax(0, .8fr) minmax(0, 1.2fr); gap: 56px; align-items: start; }
  .uc-prompt { background: var(--white); border: 1px solid var(--line); border-radius: 18px; padding: 24px; font-size: 18px; line-height: 2; box-shadow: 0 30px 60px -45px rgba(46,41,38,.5); }
  .uc-fill { font-weight: 500; color: var(--orange-ink); background: var(--clay-bg); border-bottom: 2px solid var(--clay); border-radius: 6px 6px 0 0; padding: 2px 8px; cursor: text; overflow-wrap: anywhere; -webkit-box-decoration-break: clone; box-decoration-break: clone; }
  .uc-fill:empty::before { content: attr(data-was); opacity: .45; }
  .uc-fill:focus { outline: 2px solid var(--clay); outline-offset: 2px; }
  .uc-prompt .row { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 20px; line-height: 1.5; }
  .uc-steps { list-style: none; display: grid; grid-template-columns: repeat(4, 1fr); gap: 16px; margin-top: 32px; }
  .uc-steps li { border-top: 2px solid var(--clay); padding-top: 16px; }
  .uc-steps b { display: block; font-weight: 600; font-size: 18px; margin-bottom: 6px; }
  .uc-steps p { color: var(--ink-3); font-size: 16px; }
  .uc-facts { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; margin-top: 28px; }
  .uc-fact { border: 1px solid var(--line); border-radius: 16px; background: var(--white); padding: 20px; }
  .uc-fact h3 { font-weight: 600; font-size: 16px; margin-bottom: 8px; }
  .uc-fact p { color: var(--ink-3); font-size: 15px; }
  .uc-tint { --surface: var(--ivory-2); }
  .uc-fact, .uc-more > .uc-card { --surface: var(--white); }
  .app-logo { border-radius: 22%; object-fit: contain; flex: none; }
  .uc-apps { display: flex; flex-wrap: wrap; gap: 8px; }
  .uc-apps span { display: inline-flex; align-items: center; gap: 8px; border: 1px solid var(--line-2); border-radius: 999px; padding: 6px 14px 6px 8px; font-size: 14px; font-weight: 500; background: var(--white); }
  .uc-with { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin-top: 22px; font-size: 14px; color: var(--ink-3); }
  .uc-bar span { display: inline-flex; align-items: center; gap: 8px; }
  .uc-rows .app-logo { grid-row: span 2; align-self: center; }
  .uc-draft .uc-from { display: flex; align-items: center; gap: 8px; }
  .uc-pick { position: relative; display: inline-block; line-height: 1.4; vertical-align: middle; }
  .uc-pick > span, .uc-pick button { display: inline-flex; align-items: center; gap: 8px; font: inherit; font-weight: 500; color: var(--ink); background: var(--white); border: 1px solid var(--line-2); border-radius: 10px; padding: 3px 10px 3px 8px; }
  .uc-pick b { font-weight: 500; }
  .uc-pick button { cursor: pointer; transition: border-color .15s, box-shadow .15s; }
  .uc-pick button::after { content: ""; width: 7px; height: 7px; margin: -4px 2px 0 2px; border: solid var(--ink-3); border-width: 0 1.5px 1.5px 0; transform: rotate(45deg); transition: transform .15s; }
  .uc-pick button:hover, .uc-pick button[aria-expanded="true"] { border-color: var(--clay); }
  .uc-pick button:focus-visible { outline: 2px solid var(--clay); outline-offset: 2px; }
  .uc-pick button[aria-expanded="true"]::after { transform: translateY(4px) rotate(225deg); }
  .uc-pick ul { position: absolute; z-index: 20; top: calc(100% + 8px); left: 0; min-width: 220px; margin: 0; padding: 6px; list-style: none; background: var(--white); border: 1px solid var(--line); border-radius: 14px; box-shadow: 0 24px 50px -20px rgba(46,41,38,.35); transform-origin: top left; animation: uc-pop .14s ease-out; }
  .uc-pick li { display: flex; align-items: center; gap: 10px; padding: 9px 12px 9px 10px; border-radius: 9px; font-size: 16px; white-space: nowrap; cursor: pointer; }
  .uc-pick li.at { background: var(--ivory-2); }
  .uc-pick li[aria-selected="true"] { font-weight: 500; }
  .uc-pick li[aria-selected="true"]::after { content: ""; width: 5px; height: 10px; margin: -3px 4px 0 auto; border: solid var(--clay); border-width: 0 2px 2px 0; transform: rotate(45deg); }
  @keyframes uc-pop { from { opacity: 0; transform: translateY(-4px) scale(.98); } }
  @media (prefers-reduced-motion: reduce) { .uc-pick ul { animation: none; } }
  .uc-world { padding: 88px 0 72px; overflow: hidden; text-align: center; }
  .uc-world h2.big, .uc-all h2.big { margin-bottom: 14px; }
  .uc-world .lead { margin: 0 auto; }
  .uc-try .fig { margin: 18px 0 0 -20px; }
  .uc-scene { display: block; width: min(980px, 100%); margin: 12px auto 20px; overflow: visible; touch-action: pan-y; }
  .uc-scene .logo { cursor: pointer; }
  .uc-world .uc-apps { justify-content: center; margin-top: 14px; }
  .uc-world .uc-apps span { padding: 9px 18px 9px 11px; font-size: 15px; }
  .uc-world .uc-apps .on { border-color: var(--clay); background: var(--clay-bg); }
  .uc-steps .fig { margin: 0 auto 4px; }
  .uc-steps .uc-mini, .uc-more .uc-mini { display: flex; gap: 8px; margin-top: 14px; }
  .uc-fact .fig { max-width: 180px; margin: 0 auto 8px; }
  .uc-fact .uc-apps { margin-bottom: 10px; }
  .uc-calc .fig { max-width: 300px; margin: 0 auto; }
  .uc-more .fig { max-width: 190px; margin: 0 auto 10px; }
  .uc-all { padding: 72px 0 40px; text-align: center; overflow: hidden; }
  .uc-all .lead { margin: 0 auto 30px; }
  .uc-belt { display: flex; width: max-content; gap: 16px; padding: 10px 0; animation: uc-belt 60s linear infinite; }
  .uc-belt.back { animation-direction: reverse; }
  .uc-belt span { display: inline-flex; align-items: center; gap: 14px; background: var(--white); border: 1px solid var(--line); border-radius: 18px; padding: 16px 24px 16px 18px; font-size: 18px; font-weight: 500; white-space: nowrap; box-shadow: 0 16px 30px -26px rgba(46,41,38,.6); }
  .uc-all:hover .uc-belt { animation-play-state: paused; }
  @keyframes uc-belt { to { transform: translateX(-50%); } }
  @media (prefers-reduced-motion: reduce) { .uc-belt { animation: none; width: auto; flex-wrap: wrap; justify-content: center; } .uc-belt [aria-hidden] { display: none; } }
  .faq-side .fig { max-width: 260px; margin-top: 28px; }
  .uc-calc { display: grid; grid-template-columns: 1fr 1.25fr; gap: 56px; margin-top: 28px; align-items: center; }
  .uc-calc label { display: block; font-size: 15px; margin-bottom: 20px; }
  .uc-calc label span { display: flex; justify-content: space-between; }
  .uc-calc output { font-weight: 600; }
  .uc-calc input { width: 100%; accent-color: var(--clay); margin-top: 8px; }
  .uc-sum { display: grid; grid-template-columns: 1fr .9fr; align-items: center; gap: 20px; --surface: var(--ink); border-radius: 18px; background: var(--ink); color: var(--white); padding: 32px; }
  .uc-sum b { display: block; font-weight: 500; font-size: clamp(40px, 5vw, 60px); line-height: 1.05; letter-spacing: -.02em; margin: 4px 0 10px; font-variant-numeric: tabular-nums; }
  .uc-sum p { color: rgba(255,255,255,.78); font-size: 15px; }
  .uc-sum .fig path { stroke: var(--white); }
  .uc-sum .fig .fig-fill { stroke: none; }
  .uc-sum .fig .fig-inner { stroke: rgba(255,255,255,.35); }
  .uc-sum .fig .fig-accent, .uc-sum .fig .fig-accentLine { stroke: var(--clay); }
  .uc-more { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; margin-top: 28px; }
  .uc-more > .uc-card { border: 1px solid var(--line); border-radius: 16px; padding: 22px; background: var(--white); }
  .uc-more h2, .uc-more h3 { font-weight: 600; font-size: 18px; margin-bottom: 6px; }
  .uc-more p { color: var(--ink-3); font-size: 15px; }
  .uc-card { display: flex; flex-direction: column; transition: border-color .2s, transform .2s; }
  .uc-card:hover, .uc-card:focus-visible { border-color: var(--clay); transform: translateY(-3px); }
  .uc-card .uc-foot { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-top: auto; padding-top: 14px; min-height: 40px; font-size: 14px; color: var(--ink-3); }
  .uc-card .uc-mini { margin: 0 !important; }
  .uc-card .uc-foot > span { display: inline-flex; align-items: center; gap: 8px; }
  .uc-card .uc-foot > span img { width: 26px; height: 26px; border-radius: 50%; object-fit: cover; background: var(--ivory-3); }
  .uc-rows.bare button { grid-template-columns: 1fr auto; }
  .uc-lib { padding: 56px 0 8px; }
  .uc-lib .wrap { display: grid; grid-template-columns: 1.3fr .7fr; gap: 40px; align-items: center; }
  .uc-lib h1 { font-weight: 500; font-size: clamp(38px, 5vw, 66px); line-height: 1.06; letter-spacing: -.025em; margin: 18px 0 20px; }
  .uc-lib .fig { max-width: 340px; margin: 0 auto; }
  .uc-find { width: 100%; max-width: 460px; margin-top: 24px; padding: 14px 18px; border: 1px solid var(--line-2); border-radius: 999px; background: var(--white); font: inherit; }
  .uc-find:focus { outline: 2px solid var(--clay); outline-offset: 2px; }
  .uc-jump { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 18px; }
  .uc-jump a { border: 1px solid var(--line-2); border-radius: 999px; padding: 7px 14px; font-size: 14px; font-weight: 500; background: var(--white); }
  .uc-jump a:hover, .uc-jump [aria-current] { border-color: var(--clay); background: var(--clay-bg); }
  .uc-dept { padding: 44px 0; }
  .uc-dept:not(.finding) .uc-card.more { display: none; }
  .uc-dept-h { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: baseline; gap: 8px 24px; }
  .uc-dept-h h2.big { font-size: clamp(30px, 3.4vw, 44px); margin-bottom: 10px; }
  .uc-dept-h a { color: var(--orange-ink); font-weight: 500; }
  .uc-start { display: grid; grid-template-columns: repeat(3, 1fr); gap: 28px; margin-top: 28px; }
  .uc-start b { display: block; font-weight: 600; font-size: 18px; margin-bottom: 6px; }
  .uc-start p { color: var(--ink-3); font-size: 16px; }
  .uc-start .fig { max-width: 170px; margin-bottom: 8px; }
  @media (max-width: 1000px) { .uc-lib .wrap, .uc-start { grid-template-columns: minmax(0, 1fr); } .uc-lib .fig { display: none; } } @media (min-width: 640px) and (max-width: 1000px) { .uc-more { grid-template-columns: 1fr 1fr !important; } }
  @media (max-width: 1000px) { .uc-hero .wrap, .uc-try, .uc-calc { grid-template-columns: minmax(0, 1fr); gap: 32px; } .uc-steps { grid-template-columns: 1fr 1fr; } .uc-facts, .uc-more { grid-template-columns: 1fr; } }
  @media (max-width: 560px) { .uc-steps li { display: grid; grid-template-columns: 112px 1fr; column-gap: 16px; align-content: start; } .uc-steps .fig { grid-row: 1 / span 4; } .uc-steps .uc-mini { margin-top: 10px; } .uc-try .fig { display: none; } .uc-sum { grid-template-columns: 1fr; padding: 26px; } .uc-scene { width: 106%; margin-left: -3%; } .uc-world { padding: 56px 0 48px; } .uc-belt span { font-size: 16px; padding: 12px 18px 12px 14px; } .uc-steps { grid-template-columns: 1fr; } .uc-sec { padding: 52px 0; } .uc-chat { padding: 16px 14px; } .uc-prompt { font-size: 17px; padding: 18px; } }
  .uc-hero, .uc-lib { background: url(/img/plus.svg) 0 100% / 507px repeat-x, var(--dots); padding: 64px 0 150px; }
  .uc-hero h1, .uc-lib h1 { font-weight: 300; letter-spacing: -.045em; line-height: 1.04; }
  .uc-hero h1 { font-size: clamp(38px, 4.6vw, 64px); } .uc-lib h1 { font-size: clamp(42px, 5.6vw, 78px); }
  .uc-by b { font-weight: 500; } .uc-by:hover { border-color: var(--clay); }
  .uc-sec, .uc-dept { padding: 96px 0; } .uc-tint { background: var(--dots), var(--ivory-2); }
  .uc-steps li { border-top: 1px solid var(--line-2); } .uc-steps b, .uc-start b, .uc-more h2, .uc-more h3 { font-weight: 500; letter-spacing: -.015em; }
  .uc-more { gap: 0; border: solid var(--line); border-width: 1px 0 0 1px; }
  .uc-more > .uc-card { border-radius: 0; border-width: 0 1px 1px 0; }
  .uc-card:hover, .uc-card:focus-visible { transform: none; border-color: var(--line); background: var(--clay-bg); --surface: var(--clay-bg); }
  .uc-foot > span { font-family: var(--mono); font-size: 12.5px; }
  .uc-world, .uc-all { overflow: clip visible; padding: 96px 0; }
  .uc-demo, .uc-prompt { box-shadow: none; } .uc-belt span { box-shadow: none; border-radius: 14px; }
  @media (max-width: 760px) { .uc-hero, .uc-lib { padding: 36px 0 120px; } .uc-sec, .uc-dept, .uc-world, .uc-all { padding: 64px 0; } }
'''

JS = '''
(() => {
  const d = JSON.parse(document.getElementById("uc-data").textContent);
  const $ = (s) => document.querySelector(s), all = (s) => [...document.querySelectorAll(s)];
  const state = d.rows.map(() => "");
  let at = 0;
  const draw = () => {
    all(".uc-rows button").forEach((b, i) => b.setAttribute("aria-pressed", String(i === at)));
    $("#uc-to").textContent = d.label + d.rows[at].to;
    $("#uc-text").textContent = d.rows[at].draft;
    if (d.rows[at].from) $("#uc-logo img").src = "/img/apps/" + d.rows[at].from + ".svg";
    if (!$("#uc-ask")) return;
    const said = state[at] || (d.rows[at].quiet ? "Just for you. Nothing to approve." : "");
    $("#uc-ask").hidden = Boolean(said);
    $("#uc-done").hidden = !said;
    $("#uc-done").textContent = said;
  };
  all(".uc-rows button").forEach((b, i) => b.addEventListener("click", () => { at = i; draw(); }));
  if ($("#uc-ask")) {
    $("#uc-yes").addEventListener("click", () => { state[at] = "Approved. " + d.sent; draw(); });
    $("#uc-no").addEventListener("click", () => { state[at] = d.skip; draw(); });
  }
  draw();

  const fills = all(".uc-fill"), picks = all(".uc-pick");
  const text = () => all(".uc-words > *").map((e) => (e.dataset.was ? e.textContent.trim() || e.dataset.was : e.classList.contains("uc-pick") ? e.querySelector("b").textContent : e.textContent)).join("");
  const link = () => {
    all("a[data-try]").forEach((a) => { a.href = d.app + "?ask=" + encodeURIComponent(text().slice(0, d.max)) + "&from=" + d.slug + "#signup"; });
  };
  fills.forEach((f) => {
    // Older browsers only know "true". Only the text is ever read, so pasted styles don't matter.
    if (f.contentEditable !== "plaintext-only") f.contentEditable = "true";
    f.addEventListener("input", () => { if (!f.textContent.trim()) f.textContent = ""; link(); });
    f.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); f.blur(); } });
  });
  // Each app menu: a button that opens a list. Arrows, Home, End, Enter, Escape and typing a first letter all work.
  picks.forEach((p) => {
    const b = p.querySelector("button"), list = p.querySelector("ul");
    if (!b) return;
    const items = [...list.children];
    let at = 0;
    const go = (i) => {
      at = (i + items.length) % items.length;
      items.forEach((o, n) => o.classList.toggle("at", n === at));
      b.setAttribute("aria-activedescendant", items[at].id);
    };
    const show = (open) => {
      list.hidden = !open;
      b.setAttribute("aria-expanded", String(open));
      if (!open) { b.removeAttribute("aria-activedescendant"); return; }
      go(items.findIndex((o) => o.getAttribute("aria-selected") === "true"));
      // Keep the list on the screen when its button is near the right edge.
      list.style.left = "0";
      list.style.left = Math.min(0, document.documentElement.clientWidth - 12 - list.getBoundingClientRect().right) + "px";
    };
    const pick = (o) => {
      items.forEach((x) => x.setAttribute("aria-selected", String(x === o)));
      b.querySelector("b").textContent = o.textContent;
      b.querySelector("img").src = o.querySelector("img").src;
      b.setAttribute("aria-label", "App: " + o.textContent);
      show(false);
      link();
    };
    // Safari doesn't focus a button on click, and the list closes when its button loses focus.
    b.addEventListener("mousedown", (e) => { e.preventDefault(); b.focus(); });
    b.addEventListener("click", () => show(list.hidden));
    b.addEventListener("blur", () => show(false));
    b.addEventListener("keydown", (e) => {
      const open = !list.hidden, k = e.key;
      if (k === "Escape" || k === "Tab") { if (open) show(false); return; }
      if (k === "Enter" || k === " ") { if (open) { e.preventDefault(); pick(items[at]); } return; }
      const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: items.length - 1 }[k];
      const typed = k.length === 1 && !e.metaKey && !e.ctrlKey ? [...items.keys()].map((n) => (at + 1 + n) % items.length).find((n) => items[n].textContent.toLowerCase().startsWith(k.toLowerCase())) : undefined;
      if (to === undefined && typed === undefined) return;
      e.preventDefault();
      if (!open) show(true);
      if (typed !== undefined) go(typed); else if (open) go(to);
    });
    // The button keeps the focus, so a tap on the list doesn't close it first.
    list.addEventListener("mousedown", (e) => e.preventDefault());
    list.addEventListener("click", (e) => { const o = e.target.closest("li"); if (o) pick(o); });
    items.forEach((o, n) => o.addEventListener("mousemove", () => go(n)));
  });
  link();
  $("#uc-copy").addEventListener("click", async (e) => {
    const b = e.currentTarget;
    try { await navigator.clipboard.writeText(text()); b.textContent = "Copied"; } catch { b.textContent = "Copy didn't work"; }
    setTimeout(() => { b.textContent = "Copy the words"; }, 1800);
  });

  const nums = all(".uc-calc input"), show = (n, unit) => (unit === "$" ? "$" + n.toLocaleString("en-US") : n.toLocaleString("en-US") + unit);
  const sum = () => {
    nums.forEach((n) => { n.parentElement.querySelector("output").textContent = show(Number(n.value), n.dataset.unit); });
    const total = nums.reduce((t, n) => t * Number(n.value) * (n.dataset.unit === "%" ? 0.01 : 1), d.times);
    $("#uc-total").textContent = show(Math.round(total), d.unit);
    $("svg[data-level]").dataset.value = Math.min(1, Math.sqrt(total / d.full));
  };
  nums.forEach((n) => n.addEventListener("input", sum));
  sum();
})();
'''


def plain_text(prompt):
    return PICK.sub(lambda m: m[1].split("|")[0], FILL.sub(r"\1", prompt))


def try_link(p):
    return f"{APP}?ask={urllib.parse.quote(plain_text(p['prompt']))}&from={p['slug']}#signup"


def with_picks(text, part):
    """The words around the ones to fill in, with each app to pick as its logo and a menu. `part` keeps the ids apart."""
    out = ""
    for i, w in enumerate(PICK.split(text)):
        if i % 2 == 0:
            out += f"<span>{esc(w)}</span>" if w else ""
            continue
        names = w.split("|")
        now = f"{logo(names[0])}<b>{esc(names[0])}</b>"
        if len(names) == 1:
            out += f'<span class="uc-pick"><span>{now}</span></span>'
            continue
        at = f"uc-pick-{part}-{i}"
        options = "".join(f'<li role="option" id="{at}-{k}" aria-selected="{"false" if k else "true"}">{logo(n, 22)}{esc(n)}</li>' for k, n in enumerate(names))
        out += f'<span class="uc-pick"><button type="button" role="combobox" aria-haspopup="listbox" aria-expanded="false" aria-controls="{at}" aria-label="App: {esc(names[0])}">{now}</button><ul role="listbox" id="{at}" aria-label="Pick the app" hidden>{options}</ul></span>'
    return out


def crumbs(trail):
    """The links above a heading, and the same trail for search engines. The last one is this page."""
    links = " / ".join(f'<a href="{u}">{esc(n)}</a>' for n, u in trail[:-1])
    schema = {"@context": "https://schema.org", "@type": "BreadcrumbList", "itemListElement": [{"@type": "ListItem", "position": i + 1, "name": n, "item": SITE + u} for i, (n, u) in enumerate(trail)]}
    return f'<div class="crumb">{links} / {esc(trail[-1][0])}</div>', schema


def faq_schema(faqs):
    return {"@context": "https://schema.org", "@type": "FAQPage", "mainEntity": [{"@type": "Question", "name": a, "acceptedAnswer": {"@type": "Answer", "text": b}} for a, b in faqs]}


def head_for(title, desc, path, schema):
    head = re.sub(r"<title>.*?</title>", lambda _: f"<title>{esc(title)}</title>", B.HEAD)
    head = re.sub(r'<meta name="description" content="[^"]*">', lambda _: f'<meta name="description" content="{esc(desc)}">', head)
    extra = f'<link rel="canonical" href="{SITE}{path}">\n' + "".join(f'<script type="application/ld+json">{json.dumps(s)}</script>\n' for s in schema) + f"<style>{CSS}</style>\n"
    return head.replace('<link rel="stylesheet" href="/assets/site.css">', '<link rel="stylesheet" href="/assets/site.css">\n' + extra)


def face(size=34):
    return f'<img src="/img/telos.webp" alt="" width="{size}" height="{size}" loading="lazy">'


def mini(names):
    return f'<div class="uc-mini">{"".join(logo(n, 26) for n in names)}</div>' if names else ""


def card(p, tag="h3", art=None, more=False):
    """A job as a card that opens its page."""
    words = " ".join([p["name"], p["line"], JOB[p["who"]][0], *p["apps"], *p["or"]]).lower()
    return f'<a class="uc-card{" more" if more else ""}" href="/use-cases/{p["slug"]}/" data-words="{esc(words)}">{figure(art or p["art"])}<{tag}>{esc(p["name"])}</{tag}><p>{esc(p["line"])}</p><div class="uc-foot"><span>{JOB[p["who"]][0]}</span>{mini(p["apps"] + p["sees"][:3])}</div></a>'


def page(p):
    dept = DEPTS[p["dept"]]
    path = f"/use-cases/{p['slug']}/"
    crumb, trail = crumbs([("Home", "/"), ("Use cases", "/use-cases/"), (dept["name"], f"/use-cases/{p['dept']}/"), (p["name"], path)])
    head = head_for(p["title"], p["desc"], path, [faq_schema(p["faqs"]), trail])

    job, job_page = JOB[p["who"]]
    img = face()
    mark = lambda r: logo(r["app"], 26) if r["app"] else ""
    go = lambda label, cls: f'<a class="btn {cls} btn-lg" data-try href="{esc(try_link(p))}">{label} <span class="arr">→</span></a>'
    rows = "".join(f'<li><button type="button" aria-pressed="{"true" if i == 0 else "false"}">{mark(r)}<span>{esc(r["name"])}</span><em>{esc(r["value"])}</em><small>{esc(r["why"])}</small></button></li>' for i, r in enumerate(p["rows"]))
    # Odd pieces are the words to fill in.
    words = "".join(f'<span class="uc-fill" role="textbox" contenteditable="plaintext-only" spellcheck="false" data-was="{esc(w)}" aria-label="{esc(w)}, change this">{esc(w)}</span>' if i % 2 else with_picks(w, i) for i, w in enumerate(FILL.split(p["prompt"])))
    steps = "".join(f"<li>{figure(f)}<b>{esc(a)}</b><p>{esc(b)}</p>{mini(apps)}</li>" for f, a, b, apps in p["steps"])
    others = [n for n in CAN_USE[p["who"]] if n not in p["apps"]]
    names = list(LOGO)
    belt = lambda some, cls: f'<div class="uc-belt {cls}">{"".join(f"<span{hide}>{logo(n, 34)}{esc(n)}</span>" for hide in ("", ' aria-hidden="true"') for n in some)}</div>'
    sliders = "".join(f'<label><span>{esc(n)} <output></output></span><input type="range" min="{lo}" max="{hi}" step="{st}" value="{v}" data-unit="{u}"></label>' for n, lo, hi, st, v, u in p["calc"]["sliders"])
    more, drawn = "", set()
    for m in (BY_SLUG[m] for m in p["more"]):
        art = next(f for f in [m["art"], *(st[0] for st in m["steps"])] if f not in drawn)
        drawn.add(art)
        more += card(m, art=art)
    works = f'Works with <div class="uc-apps">{chips(p["apps"])}</div>' if p["apps"] else f'{"Links" if p["who"] == "automations" else "Checks"} <div class="uc-apps">{chips(p["sees"])}</div>' if p["sees"] else "Works right away"
    acts = '''<span id="uc-ask"><button type="button" class="yes" id="uc-yes">Approve</button> <button type="button" id="uc-no">Skip</button></span><span class="ok" id="uc-done" hidden></span>''' if p["sent"] else esc(p["foot"])
    chip_row = "".join(f'<span class="on">{logo(n, 24)}{esc(n)}</span>' for n in p["apps"] + p["sees"]) + "".join(f"<span>{logo(n, 24)}{esc(n)}</span>" for n in others)
    data = json.dumps({"slug": p["slug"], "label": p["label"], "rows": p["rows"], "sent": p["sent"], "skip": p["skip"], "app": APP, "max": ASK_MAX, "times": p["calc"]["times"], "unit": p["calc"]["unit"], "full": p["calc"]["full"]}).replace("<", "\\u003c")

    body = f'''<main id="top">
  <section class="uc-hero">
    <div class="wrap">
      <div>
        {crumb}
        <h1>{esc(p["h1"][0])} <span class="clay">{esc(p["h1"][1])}</span></h1>
        <p class="lead">{esc(p["lead"])}</p>
        <div class="hero-ctas">{go("Try it free", "btn-dark")}<a class="btn btn-ghost btn-lg" href="#try">Make it yours</a></div>
        <p class="uc-small">Free for 14 days. All you need is an email address.</p>
        <div class="uc-with">{works}</div>
        <a class="uc-by" href="{job_page}">{img}<span>One of many ways Telos <b>{job[0].lower() + job[1:]}</b></span></a>
      </div>
      <div>
        <div class="uc-demo" role="group" aria-label="A sample result you can try">
          <div class="uc-bar"><span>{"".join(logo(n, 18) for n in p["apps"] + p["sees"])}{esc(p["when"])}</span><span>Sample</span></div>
          <div class="uc-chat">
            <div class="uc-me">{esc(p["asked"])}</div>
            <div class="uc-say">{img}<div><b class="who">Telos</b>{esc(p["answer"])}
              <ul class="uc-rows{"" if p["rows"][0]["app"] else " bare"}">{rows}</ul>
              <div class="uc-draft"><small class="uc-from">{f'<i id="uc-logo">{logo(p["sends"], 18)}</i>' if p["sends"] else ""}<span id="uc-to"></span></small><p id="uc-text"></p>
                <div class="uc-acts" aria-live="polite">{acts}</div>
              </div></div></div>
          </div>
        </div>
        <p class="uc-note">{"Go ahead, press the buttons." if p["sent"] else "Tap a line to read it."} The names and numbers are made up.</p>
      </div>
    </div>
  </section>

  <section class="uc-sec uc-tint" id="try">
    <div class="wrap uc-try">
      <div><h2 class="big">Make it yours</h2><p class="lead">{esc(p["try_lead"])}</p>{figure("plane")}</div>
      <div class="uc-prompt"><div class="uc-words">{words}</div>
        <div class="row">{go("Ask Telos this", "btn-dark")}<button type="button" class="btn btn-ghost btn-lg" id="uc-copy">Copy the words</button></div></div>
    </div>
  </section>

  <section class="uc-world"><div class="wrap">
    <h2 class="big">{esc(p["world_head"][0])} <span class="clay">{esc(p["world_head"][1])}</span></h2>
    <p class="lead">{esc(p["world"])}</p>
    {scene(p)}
    <div class="uc-apps">{chip_row}</div>
  </div></section>

  <section class="uc-sec uc-tint"><div class="wrap">
    <h2 class="big">How it works</h2>
    <ol class="uc-steps">{steps}</ol>
    <div class="uc-facts">
      <div class="uc-fact">{figure("plug")}<h3>What you {"connect" if p["apps"] else "need"}</h3>{f'<div class="uc-apps">{chips(p["apps"] + p["or"])}</div>' if p["apps"] else ""}<p>{esc(p["apps_note"])}</p></div>
      <div class="uc-fact">{figure("clock")}<h3>When it runs</h3><p>{esc(p["runs"])}</p></div>
      <div class="uc-fact">{figure("gate")}<h3>What needs your approval</h3><p>{esc(p["ok"])}</p></div>
    </div>
  </div></section>

  <section class="uc-sec"><div class="wrap">
    <h2 class="big">{esc(p["calc"]["head"])}</h2>
    <p class="lead">{esc(p["calc"]["lead"])}</p>
    <div class="uc-calc"><div>{sliders}</div><div class="uc-sum" aria-live="polite"><div>{esc(p["calc"]["label"])}<b id="uc-total"></b><p>{esc(p["calc"]["note"])}</p></div><svg class="fig" data-level="{p["calc"]["shows"]}" data-value="0" viewBox="46 37 308 246" aria-hidden="true" focusable="false"></svg></div></div>
  </div></section>

  <section class="uc-sec uc-tint"><div class="wrap">
    <h2 class="big">What to try next</h2>
    <div class="uc-more">{more}</div>
  </div></section>

  <section class="uc-all">
    <div class="wrap"><h2 class="big">{len(LOGO)} apps, <span class="clay">one assistant.</span></h2><p class="lead">Telos uses these for posts, support, projects and more. Connect only the ones you need.</p></div>
    {belt(names[:12], "")}{belt(names[12:], "back")}
  </section>

'''
    final = B.final(esc(p["final"]))
    tail = f'<script type="application/json" id="uc-data">{data}</script>\n<script>{JS}</script>\n<script src="/assets/figures.js" defer></script>\n'
    faq = B.faq_block(esc(p["faq_title"]), [(esc(a), esc(b)) for a, b in p["faqs"]]).replace("<span>→</span></a></div>", f"<span>→</span></a>{figure('bubbles')}</div>", 1)
    return head + body + faq + final + B.FOOTER.replace("</body>", tail + "</body>")


def index_page(title, desc, path, trail, hero, body, faqs=()):
    """The library and the department pages: cards that open the jobs."""
    crumb, schema = crumbs(trail)
    find = """<script>
(() => {
  const box = document.querySelector(".uc-find");
  if (!box) return;
  box.addEventListener("input", () => {
    const words = box.value.toLowerCase().split(" ").filter(Boolean);
    let any = false;
    document.querySelectorAll(".uc-dept").forEach((d) => {
      let shown = 0;
      // A search looks through every job, also the ones a department keeps for its own page.
      d.classList.toggle("finding", words.length > 0);
      d.querySelectorAll(".uc-card").forEach((c) => { const on = words.every((w) => c.dataset.words.includes(w)); c.hidden = !on; c.style.display = on ? "" : "none"; if (on) shown++; });
      d.hidden = !shown;
      any = any || shown > 0;
    });
    document.querySelector(".uc-none").hidden = any;
  });
})();
</script>
"""
    faq = B.faq_block("Good to know", [(esc(a), esc(b)) for a, b in faqs]) if faqs else ""
    final = B.final("Pick one job, change a few words, and see what comes back.")
    tail = find + '<script src="/assets/figures.js" defer></script>\n'
    return (head_for(title, desc, path, [schema] + ([faq_schema(faqs)] if faqs else []))
            + f'<main id="top">\n<section class="uc-lib"><div class="wrap"><div>{crumb}{hero}</div></div></section>\n{body}\n' + faq + final + B.FOOTER.replace("</body>", tail + "</body>"))


def jump(now=""):
    here = lambda k: ' aria-current="page"' if k == now else ""
    return '<nav class="uc-jump" aria-label="Departments">' + "".join(f'<a href="/use-cases/{k}/"{here(k)}>{esc(d["name"])}</a>' for k, d in DEPTS.items()) + "</nav>"


# How many jobs the library shows for each department. Its own page has the rest.
FIRST = 6


def library():
    hero = (f'<h1>Work for every team, <span class="clay">ready to hand over.</span></h1><p class="lead">{len(PAGES)} jobs Telos can take on, sorted by department. Open one, change the words to fit your business, and try it.</p>'
            f'<input class="uc-find" type="search" placeholder="Search, like invoices or HubSpot" aria-label="Search the jobs">{jump()}</div><div>{figure("table")}')
    body = '<p class="uc-none wrap" role="status" hidden>No job matches that. Try one word, like email.</p>'
    for i, (k, d) in enumerate(DEPTS.items()):
        jobs = [p for p in PAGES if p["dept"] == k]
        body += f'<section class="uc-dept{" uc-tint" if i % 2 else ""}" id="{k}"><div class="wrap"><div class="uc-dept-h"><h2 class="big">{esc(d["name"])}</h2><a href="/use-cases/{k}/">See all {len(jobs)} {esc(d["name"].lower())} jobs →</a></div><p class="lead">{esc(d["short"])}</p><div class="uc-more">{"".join(card(p, more=i >= FIRST) for i, p in enumerate(jobs))}</div></div></section>'
    return index_page(f"{len(PAGES)} Jobs Telos Can Do | Morning Telos", "Browse jobs one AI assistant can do for every team, from invoice reminders to planning posts. Try any of them free for 14 days.", "/use-cases/", [("Home", "/"), ("Use cases", "/use-cases/")], hero, body)


def dept_page(k):
    d = DEPTS[k]
    jobs = [p for p in PAGES if p["dept"] == k]
    path = f"/use-cases/{k}/"
    hero = f'<h1>{esc(d["h1"][0])} <span class="clay">{esc(d["h1"][1])}</span></h1><p class="lead">{esc(d["lead"])}</p>{jump(k)}</div><div>{figure(d["figure"])}'
    start = "".join(f"<div>{figure(f)}<b>{esc(a)}</b><p>{esc(b)}</p></div>" for f, a, b in d["start"])
    body = (f'<section class="uc-dept"><div class="wrap"><div class="uc-more">{"".join(card(p, "h2") for p in jobs)}</div></div></section>'
            f'<section class="uc-sec uc-tint"><div class="wrap"><h2 class="big">Where to start</h2><div class="uc-start">{start}</div></div></section>')
    return index_page(d["title"], d["desc"], path, [("Home", "/"), ("Use cases", "/use-cases/"), (d["name"], path)], hero, body, d["faqs"])


COST = ("What does it cost?", "It's free for 14 days, and all you need is an email address. After that, it's $59 a month for your whole team, with 4,000 credits.")
REPEAT = "It runs once when you send the message. To repeat it, ask Telos to make it an automation, pick the days and the time, and turn it on."
SMALL = {"a", "an", "and", "are", "before", "by", "for", "from", "in", "into", "is", "of", "on", "or", "that", "the", "to", "who", "with", "your"}


def address(name):
    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")


def title_case(name):
    return " ".join(w if i and w in SMALL else w[0].upper() + w[1:] for i, w in enumerate(name.split()))


def fill(p):
    """The parts of a job that follow from the others, then the checks every page has to pass."""
    # A renamed job keeps its first address in "slug".
    p.setdefault("slug", address(p["name"]))
    for k, v in {"apps": [], "or": [], "sees": [], "sends": None, "sent": None, "skip": "Skipped, just as you asked.", "foot": "This one only reads your apps."}.items():
        p.setdefault(k, v)
    mail = p["sends"] in ("Gmail", "Outlook")
    p.setdefault("label", "Draft to " if mail else "")
    if mail and not p["sent"]:
        p["sent"] = "In the real app, the email goes out from your own inbox."
    p.setdefault("title", f"{title_case(p['name'])} with AI | Morning Telos")
    p.setdefault("desc", f"{p['line']} Try the sample, then use it free for 14 days.")
    p.setdefault("try_lead", "Change the orange words" + (" and pick your own apps" if any("|" in w for w in PICK.findall(p["prompt"])) else "") + f". One click takes you to Telos with your message typed in and ready to send.")
    p.setdefault("world_head", ("Telos works in", "the apps you have."))
    first = (p["apps"] + p["sees"] + [None])[0]
    p["rows"] = [dict(zip(("name", "value", "why", "to", "draft", "app"), (*r, first)[:6] if len(r) == 5 else r)) for r in p["rows"]]
    for r in p["rows"]:
        # A job that writes to more than one app shows each row's own. A private note has nothing to approve.
        r["from"] = LOGO[r["app"]] if p.get("mixed") else None
        r["quiet"] = r["to"] == "Only you see this"
    # Every other app they can pick, once each.
    p["or"] = [n for n in dict.fromkeys([*p["or"], *(n for w in PICK.findall(p["prompt"]) for n in w.split("|"))]) if n not in p["apps"]]
    p["runs"] = (REPEAT if p["freq"] != "ask" else "Whenever you ask in chat.") + " " + p["runs"]
    c = p["calc"]
    p["calc"] = {**dict(zip(("head", "sliders", "times", "shows", "full", "unit", "label", "note"), c)), "lead": "Move the sliders to match your business. It's a rough guess to help you see how much time you could get back."}
    p["faqs"] = [*p["faqs"], COST]
    check(p)


def check(p):
    s = p["slug"]
    ok = lambda yes, why: yes or sys.exit(f"{s}: {why}")
    # The longest message someone can pick, before they type.
    n = len(PICK.sub(lambda m: max(m[1].split("|"), key=len), FILL.sub(r"\1", p["prompt"])))
    ok(n <= ASK_MAX, f"the message is {n} characters, over {ASK_MAX}")
    ok(p["dept"] in DEPTS and p["freq"] in ("daily", "weekly", "ask"), "dept or freq")
    ok(len(p["title"]) <= 70, f"the title is {len(p['title'])} characters")
    ok(70 <= len(p["desc"]) <= 165, f"the description is {len(p['desc'])} characters")
    ok(len(p["rows"]) == 3 and len(p["steps"]) == 4 and len(p["faqs"]) == 5 and len(p["more"]) == 3, "needs 3 rows, 4 steps, 4 questions and 3 related jobs")
    ok(s not in p["more"] and all(m in BY_SLUG for m in p["more"]), "a related job doesn't exist")
    ok({f for f, *_ in p["steps"]} <= FIGURES and len({f for f, *_ in p["steps"]}) == 4, "the steps' drawings")
    picks = [n for w in PICK.findall(p["prompt"]) for n in w.split("|")]
    used = {*p["apps"], *p["or"], *picks, *(n for st in p["steps"] for n in st[3])} | ({p["sends"]} if p["sends"] else set())
    ok(used <= {*CAN_USE[p["who"]], *p["sees"]}, f"{p['who']} jobs can't use {used - set(CAN_USE[p['who']])}")
    ok("\u2014" not in json.dumps(p, ensure_ascii=False), "has a long dash")


SITE = "https://morningtelos.com"
BY_SLUG = {p.get("slug") or address(p["name"]): p for p in PAGES}
for job in PAGES:
    fill(job)
    # Each card shows one of the job's four drawings, the one its department has used least.
    used = [p["art"] for p in PAGES if p["dept"] == job["dept"] and "art" in p]
    job["art"] = min((st[0] for st in job["steps"]), key=used.count)
assert len(BY_SLUG) == len(PAGES) and not set(BY_SLUG) & set(DEPTS), "two pages share an address"



def built():
    """Every page's HTML by its folder in site/use-cases. "" is the library."""
    return {"": library(), **{k: dept_page(k) for k in DEPTS}, **{p["slug"]: page(p) for p in PAGES}}


if __name__ == "__main__":
    # build_agent imports this file. Without this it would load twice, and add the shared questions twice.
    sys.modules["build_use_case"] = sys.modules[__name__]
    import build_agent
    out = built()
    for slug, text in out.items():
        f = B.ROOT / "use-cases" / slug / "index.html"
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_text(text)
    build_agent.sitemap([f"{SITE}/use-cases/{s}/" if s else f"{SITE}/use-cases/" for s in out])
    print("wrote", len(out), "pages")
