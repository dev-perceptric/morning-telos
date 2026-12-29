#!/usr/bin/env python3
"""Builds one landing page per AI teammate: site/ai-employees/<slug>/. The copy is in agents.py.

The sample jobs, their apps and their words come from scripts/use_cases/ through build_use_case.py, so a teammate's page
only shows jobs and apps that have a page of their own. The menu and footer come from the homepage, the prices from
build_pricing.py, and the moving drawings from site/assets/figures.js. Usage: python3 scripts/build_agent.py"""
import pathlib
import re
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import build_service as bs  # noqa: E402
import build_use_case as U  # noqa: E402
from agents import AGENTS  # noqa: E402

ROOT = bs.ROOT
SECTION = "ai-employees"
SIGN_UP = "https://chat.morningtelos.com/#signup"
esc = U.esc

# ---------- the team ----------
# key, name, title, role, slug, image height, alt text
TEAM = [
    ("alexander", "Alexander", "the Emperor", "Chief of Staff", "ai-chief-of-staff"),
    ("midas", "Midas", "the Merchant", "Sales", "ai-sales-rep"),
    ("irene", "Irene", "the Peacemaker", "Support", "ai-customer-support"),
    ("cleo", "Cleo", "the Timekeeper", "Scheduling", "ai-scheduling-assistant"),
    ("cyrus", "Cyrus", "the Messenger", "Email", "ai-email-marketing"),
    ("leo", "Leo", "the Storyteller", "Social", "ai-social-media-manager"),
    ("theseus", "Theseus", "the Librarian", "SEO", "ai-seo-specialist"),
    ("archon", "Archon", "the Connector", "Automation Builder", "ai-automation-builder"),
]
# One short line per teammate, shown under their name in the team wheel.
LINES = dict(
    alexander="Sees the whole business at once. He plans your week and hands each job to the right teammate.",
    midas="Turns leads into gold. He replies in minutes and follows up until the call is on your calendar.",
    irene="Keeps the peace in your inbox. She answers every customer kindly, in your voice, day or night.",
    cleo="Master of the hours. She finds a time that works for everyone and books it for you.",
    cyrus="Carries your news to every inbox. He writes your emails and sends them at the right moment.",
    leo="Tells your story every day. He plans your posts and writes captions people stop for.",
    theseus="The diligent librarian. He learns what your customers search for and maps the way to the top of Google and AI answers.",
    archon="Links the apps you already use. Say what should happen and he builds the automation, ready for your OK.",
)
IMG_H = dict(alexander=974, midas=955, irene=926, cleo=924, cyrus=910, leo=890, theseus=912, archon=900)


def team_strip(current=None, head='Meet the rest of <span class="clay">the team.</span>'):
    """The rest of the team as a wheel of full statues. Scrolling spins it, and the name below follows the front one.
    site/assets/site.js (block "team wheel") drives it. Without JS it is a row you can swipe."""
    roles = {x["key"]: x["role_long"] for x in AGENTS}
    # On an agent's page: the other seven, starting after them. On the homepage (current=None): all eight.
    i0 = next((i for i, x in enumerate(TEAM) if x[0] == current), None)
    rest = TEAM if i0 is None else TEAM[i0 + 1:] + TEAM[:i0]
    items = ''.join(
        f'<a class="roul-item" href="/{SECTION}/{slug}/" data-name="{n} {t}" data-role="The AI {roles[k]}" data-line="{LINES[k]}" data-first="{n}">'
        f'<img src="/img/team/{k}.webp" alt="{n} {t}, AI {roles[k]}" width="900" height="{IMG_H[k]}" loading="lazy" draggable="false">'
        f'<span class="roul-cap"><b>{n} {t}</b><small>The AI {roles[k]}</small></span></a>'
        for k, n, t, r, slug in rest)
    dots = ''.join(f'<button class="roul-dot" type="button" aria-label="Show {n} {t}"></button>' for k, n, t, r, slug in rest)
    k, n, t, r, slug = rest[0]
    return f'''  <section class="roul" id="team" style="--n:{len(rest)}">
    <div class="roul-pin">
      <div class="wrap roul-head">
        <h2 class="big rv">{head}</h2>
        <p class="roul-hint">Scroll to spin</p>
      </div>
      <div class="roul-stage">{items}<i class="roul-floor" aria-hidden="true"></i></div>
      <div class="wrap roul-info">
        <button class="roul-btn" type="button" data-step="-1" aria-label="Previous teammate"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg></button>
        <div class="roul-name" aria-live="polite"><b>{n} {t}</b><small>The AI {roles[k]}</small><p>{LINES[k]}</p><a href="/{SECTION}/{slug}/">Meet {n} &rarr;</a></div>
        <button class="roul-btn" type="button" data-step="1" aria-label="Next teammate"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg></button>
      </div>
      <div class="roul-dots">{dots}</div>
    </div>
  </section>

'''


CSS = """
  .ag section { position: relative; }
  .ag-sec { padding-top: 120px; }
  .ag-sec > .head { max-width: 700px; margin-bottom: 36px; }
  .ag-sec > .head .lead { margin-top: 14px; }
  .ag-hero { padding: 52px 0 0; text-align: center; }
  .ag-hero .crumb { margin-bottom: 20px; }
  .ag-hero h1 { font-weight: 500; font-size: clamp(42px, 6vw, 80px); line-height: 1.03; letter-spacing: -.035em; margin: 0 auto 18px; max-width: 14ch; text-wrap: balance; }
  .ag-hero .lead { max-width: 56ch; margin: 0 auto 26px; }
  .ag-go { display: flex; justify-content: center; flex-wrap: wrap; gap: 10px; }
  .ag-facts { display: flex; justify-content: center; flex-wrap: wrap; gap: 8px 24px; margin-top: 20px; font-size: 14.5px; color: var(--ink-3); }
  .ag-facts span { display: inline-flex; align-items: center; gap: 7px; }
  .ag-facts svg { width: 17px; height: 17px; fill: none; stroke: var(--clay-hover); stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; }
  .ag-stage { position: relative; margin-top: 34px; border-radius: 32px; background: var(--ivory-2); text-align: left; --surface: var(--white); }
  .ag-stage .uc-scene { display: block; width: 80%; max-width: 900px; margin: 0 2% 0 auto; }
  .ag-badge { position: absolute; left: 34px; top: -22px; width: 212px; transform: rotate(-5deg); transform-origin: 50% 0; border-radius: 18px; background: var(--white); box-shadow: inset 0 0 0 1px var(--line), 0 30px 50px -28px rgba(46,41,38,.5); transition: transform .5s var(--ease); }
  .ag-badge:hover { transform: rotate(0deg); }
  .ag-badge .strap { display: flex; flex-direction: column; align-items: center; gap: 7px; padding: 9px 0 10px; border-radius: 18px 18px 0 0; background: var(--clay); color: #2e2926; font-size: 13px; font-weight: 600; }
  .ag-badge .strap::before { content: ""; width: 40px; height: 7px; border-radius: 9px; background: var(--white); }
  .ag-badge .in { padding: 16px 18px; }
  .ag-badge img.me { display: block; width: 84px; height: 84px; margin: 0 auto 10px; border-radius: 50%; object-fit: cover; background: var(--ivory-2); }
  .ag-badge b.n { display: block; text-align: center; font-size: 21px; font-weight: 600; letter-spacing: -.01em; }
  .ag-badge .r { display: block; text-align: center; color: var(--ink-3); font-size: 14px; margin-bottom: 12px; }
  .ag-badge dl { display: grid; gap: 9px; font-size: 13.5px; }
  .ag-badge dt { color: var(--ink-3); font-size: 12.5px; }
  .ag-badge dd { font-weight: 500; }
  .ag-badge .app-logo { display: inline-block; width: 20px; height: 20px; margin-right: 6px; vertical-align: middle; }
  .ag-toast { position: absolute; left: 50%; bottom: -34px; transform: translateX(-50%); width: min(600px, calc(100% - 28px)); display: grid; border-radius: 18px; background: var(--white); box-shadow: inset 0 0 0 1px var(--line), 0 24px 44px -26px rgba(46,41,38,.45); }
  .ag-toast > a { grid-area: 1 / 1; display: flex; align-items: center; gap: 12px; padding: 13px 16px; opacity: 0; visibility: hidden; transform: translateY(8px); transition: opacity .4s, transform .4s var(--ease), visibility .4s; }
  .ag-toast > a.on { opacity: 1; visibility: visible; transform: none; }
  .ag-toast img.me { width: 38px; height: 38px; border-radius: 50%; object-fit: cover; background: var(--ivory-2); flex: none; }
  .ag-toast span.t { min-width: 0; flex: 1; font-size: 15px; line-height: 1.35; }
  .ag-toast b { display: block; font-weight: 600; }
  .ag-toast small { color: var(--ink-3); font-size: 13.5px; }
  .ag-toast .uc-mini { flex: none; }
  .uc-mini { display: flex; gap: 6px; }
  .uc-mini .app-logo { width: 24px; height: 24px; }
  .app-logo { object-fit: contain; }
  .ag-belt { padding-top: 92px; text-align: center; }
  .ag-belt p { color: var(--ink-3); font-size: 15px; margin-bottom: 18px; }
  .ag-belt div { display: flex; justify-content: center; flex-wrap: wrap; gap: 12px; }
  .ag-belt span { display: inline-flex; align-items: center; gap: 9px; padding: 9px 16px 9px 11px; border-radius: 999px; box-shadow: inset 0 0 0 1px var(--line); font-size: 15px; font-weight: 500; }
  .ag-app { display: grid; grid-template-columns: 300px minmax(0, 1fr); border-radius: 24px; overflow: hidden; background: var(--ivory-2); box-shadow: inset 0 0 0 1px var(--line), 0 40px 70px -50px rgba(46,41,38,.5); }
  .ag-list { padding: 12px; background: var(--white); border-right: 1px solid var(--line); }
  .ag-list button { position: relative; display: block; width: 100%; padding: 13px 14px; border-radius: 14px; text-align: left; overflow: hidden; }
  .ag-list button:hover { background: var(--ivory-2); }
  .ag-list button[aria-selected=true] { background: var(--clay-bg); }
  .ag-list b { display: block; font-size: 15px; font-weight: 600; }
  .ag-list small { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-top: 7px; color: var(--ink-3); font-size: 13px; }
  .ag-list .app-logo { width: 18px; height: 18px; }
  .ag-list button::after { content: ""; position: absolute; left: 0; bottom: 0; height: 2.5px; width: 100%; background: var(--clay); transform: scaleX(0); transform-origin: 0 50%; }
  .ag-app.auto .ag-list button[aria-selected=true]::after { animation: ag-fill 8s linear forwards; }
  .ag-app.held .ag-list button::after { animation-play-state: paused !important; }
  @keyframes ag-fill { to { transform: scaleX(1); } }
  .ag-pane { padding: 26px 30px; display: grid; gap: 14px; align-content: start; min-height: 520px; }
  .ag-pane[hidden] { display: none; }
  .ag-you { justify-self: end; max-width: 80%; padding: 11px 16px; border-radius: 18px 18px 4px 18px; background: var(--ink); color: #fff; font-size: 15px; }
  .ag-msg { display: grid; grid-template-columns: 36px minmax(0, 1fr); gap: 12px; }
  .ag-msg > img { width: 36px; height: 36px; border-radius: 50%; object-fit: cover; background: var(--ivory-3); }
  .ag-msg p { font-size: 15.5px; }
  .ag-msg .who { font-weight: 600; font-size: 14px; }
  .ag-rows { list-style: none; margin-top: 12px; border-radius: 16px; background: var(--white); box-shadow: inset 0 0 0 1px var(--line); }
  .ag-rows li { display: grid; grid-template-columns: 24px minmax(0, 1fr) auto; gap: 2px 12px; align-items: center; padding: 11px 16px; font-size: 14.5px; }
  .ag-rows li.no { grid-template-columns: minmax(0, 1fr) auto; }
  .ag-rows li + li { border-top: 1px solid var(--line); }
  .ag-rows .app-logo { width: 22px; height: 22px; }
  .ag-rows b { font-weight: 600; display: block; }
  .ag-rows small { color: var(--ink-3); font-size: 13.5px; }
  .ag-rows em { font-style: normal; font-weight: 500; font-size: 13.5px; padding: 3px 10px; border-radius: 99px; background: var(--ivory-2); }
  .ag-card { margin-top: 12px; border-radius: 16px; background: var(--white); box-shadow: inset 0 0 0 1px var(--line); overflow: hidden; }
  .ag-card .h { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 11px 16px; border-bottom: 1px solid var(--line); font-size: 14.5px; font-weight: 600; }
  .ag-pill { font-size: 12.5px; font-weight: 600; padding: 4px 11px; border-radius: 99px; background: var(--clay-bg); color: var(--orange-ink); white-space: nowrap; }
  .ag-pill.read { background: var(--ivory-2); color: var(--ink-3); }
  .ag-pill.auto { background: #e6f1e6; color: #2f5d33; }
  .ag-card .d { padding: 13px 16px; white-space: pre-line; font-size: 14.5px; color: var(--ink-2); max-height: 172px; overflow: hidden; -webkit-mask-image: linear-gradient(#000 70%, transparent); mask-image: linear-gradient(#000 70%, transparent); }
  .ag-card .a { display: flex; align-items: center; gap: 8px; padding: 4px 16px 14px; font-size: 14px; color: var(--ink-3); }
  .ag-card .a button { padding: 8px 15px; border-radius: 99px; font-size: 14px; font-weight: 600; box-shadow: inset 0 0 0 1px var(--line-2); color: var(--ink); }
  .ag-card .a button:first-child { background: var(--ink); color: #fff; box-shadow: none; }
  .ag-under { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 12px; margin-top: 16px; font-size: 14.5px; color: var(--ink-3); }
  .ag-under button { font-weight: 600; color: var(--ink); padding: 7px 14px; border-radius: 99px; box-shadow: inset 0 0 0 1px var(--line-2); }
  .ag-does { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; }
  .ag-do { display: flex; flex-direction: column; padding: 22px 24px 24px; border-radius: 22px; box-shadow: inset 0 0 0 1px var(--line); transition: box-shadow .25s; }
  .ag-do:hover { box-shadow: inset 0 0 0 1px var(--line-2), 0 24px 40px -34px rgba(46,41,38,.5); }
  .ag-do .fig { max-width: 150px; margin: 0 0 12px -8px; }
  .ag-do h3 { font-size: 19px; font-weight: 600; letter-spacing: -.01em; }
  .ag-do p { margin: 6px 0 16px; color: var(--ink-3); font-size: 15.5px; }
  .ag-do .uc-mini { margin-top: auto; min-height: 24px; }
  .ag-pills { display: flex; flex-wrap: wrap; gap: 9px; margin-top: 18px; }
  .ag-pills a { display: inline-flex; align-items: center; gap: 9px; padding: 9px 15px; border-radius: 99px; background: var(--ivory-2); font-size: 14.5px; font-weight: 500; transition: background .2s; }
  .ag-pills a:hover { background: var(--clay-bg); }
  .ag-pills a.all { background: var(--ink); color: #fff; }
  .ag-pills .app-logo { width: 18px; height: 18px; }
  .ag-h3 { margin-top: 44px; font-size: 19px; font-weight: 600; }
  .ag-week { border-radius: 24px; box-shadow: inset 0 0 0 1px var(--line); overflow: hidden; }
  .ag-week .row { display: grid; grid-template-columns: 290px repeat(5, minmax(0, 1fr)); }
  .ag-week .row + .row { border-top: 1px solid var(--line); }
  .ag-week .row > * { padding: 14px 10px; border-left: 1px solid var(--line); }
  .ag-week .row > :first-child { border-left: 0; padding: 14px 20px; }
  .ag-week .days { background: var(--ivory-2); font-size: 14px; font-weight: 600; }
  .ag-week .job { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
  .ag-week .job b { display: block; font-size: 15px; font-weight: 600; }
  .ag-week .job small { color: var(--ink-3); font-size: 13px; }
  .ag-week .app-logo { width: 20px; height: 20px; }
  .ag-slot { display: flex; align-items: center; gap: 7px; height: 100%; min-height: 40px; padding: 7px 10px; border-radius: 11px; background: var(--ivory-2); font-size: 13.5px; font-weight: 500; line-height: 1.25; opacity: 0; transform: scale(.9); transition: opacity .4s calc(var(--k) * 70ms), transform .4s var(--ease) calc(var(--k) * 70ms); }
  .ag-slot.big { background: var(--clay-bg); color: var(--orange-ink); }
  .ag-slot svg { width: 13px; height: 13px; flex: none; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
  .ag-week.in .ag-slot { opacity: 1; transform: none; }
  .ag-slack { display: grid; grid-template-columns: minmax(0, .82fr) minmax(0, 1.18fr); gap: 56px; align-items: center; }
  .ag-ways { list-style: none; display: grid; gap: 20px; margin-top: 28px; }
  .ag-ways li { display: grid; grid-template-columns: 44px 1fr; gap: 14px; align-items: center; }
  .ag-ways .ic { display: grid; place-items: center; width: 44px; height: 44px; border-radius: 13px; box-shadow: inset 0 0 0 1px var(--line); }
  .ag-ways .ic .app-logo { width: 24px; height: 24px; }
  .ag-ways .ic.two { display: flex; justify-content: center; align-items: center; gap: 2px; } .ag-ways .ic.two .app-logo { width: 17px; height: 17px; }
  .ag-ways .mark { transform: scale(.9); }
  .ag-ways b { display: block; font-weight: 600; }
  .ag-ways small { color: var(--ink-3); font-size: 14.5px; }
  .sl-win { display: grid; grid-template-columns: 150px minmax(0, 1fr); border-radius: 20px; overflow: hidden; background: var(--white); box-shadow: inset 0 0 0 1px var(--line), 0 40px 70px -50px rgba(46,41,38,.6); }
  .sl-side { padding: 16px 12px; background: #3f0e40; color: #d9c5da; font-size: 14px; display: grid; gap: 3px; align-content: start; }
  .sl-side b { display: flex; align-items: center; gap: 8px; color: #fff; font-weight: 600; margin-bottom: 10px; }
  .sl-side span { padding: 4px 8px; border-radius: 7px; } .sl-side span.on { background: #1164a3; color: #fff; }
  .sl-main { padding: 0 20px 20px; min-height: 380px; }
  .sl-main .top { padding: 14px 0; margin-bottom: 16px; border-bottom: 1px solid var(--line); font-weight: 600; font-size: 15px; }
  .sl-m { display: grid; grid-template-columns: 38px minmax(0, 1fr); gap: 11px; margin-bottom: 18px; font-size: 15px; }
  .sl-m .av { width: 38px; height: 38px; border-radius: 9px; object-fit: cover; background: var(--ivory-3); display: grid; place-items: center; font-weight: 600; font-size: 14px; }
  .sl-m .av .mark { transform: scale(.8); }
  .sl-m b { font-weight: 600; } .sl-m time { color: var(--ink-3); font-size: 13px; margin-left: 6px; }
  .sl-m i.at { font-style: normal; color: #1264a3; background: #e8f5fa; border-radius: 4px; padding: 0 3px; }
  .sl-m ul { list-style: none; margin-top: 8px; padding-left: 12px; border-left: 3px solid var(--line-2); display: grid; gap: 5px; color: var(--ink-2); }
  .ag-ctl { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 56px; align-items: center; }
  .ag-rules { padding: 10px; border-radius: 24px; background: var(--ivory-2); }
  .ag-rules .h { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px; padding: 8px 10px 14px; font-weight: 600; }
  .ag-rules .h > span { display: inline-flex; align-items: center; gap: 10px; }
  .ag-rules .h img { width: 34px; height: 34px; border-radius: 50%; object-fit: cover; background: var(--ivory-3); }
  .ag-sw { display: flex; padding: 3px; border-radius: 99px; background: var(--ivory-3); }
  .ag-sw button { padding: 7px 13px; border-radius: 99px; font-size: 13.5px; font-weight: 600; color: var(--ink-3); }
  .ag-sw button[aria-pressed=true] { background: var(--white); color: var(--ink); box-shadow: 0 1px 3px rgba(46,41,38,.18); }
  .ag-rules ul { list-style: none; border-radius: 16px; background: var(--white); box-shadow: inset 0 0 0 1px var(--line); }
  .ag-rules li { display: grid; grid-template-columns: 26px 1fr auto; align-items: center; gap: 12px; padding: 14px 16px; font-size: 15px; font-weight: 500; }
  .ag-rules li + li { border-top: 1px solid var(--line); }
  .ag-rules li .app-logo { width: 22px; height: 22px; } .ag-rules li svg { width: 22px; height: 22px; fill: none; stroke: var(--ink-3); stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }
  .ag-ctl .pts { list-style: none; display: grid; gap: 12px; margin-top: 24px; }
  .ag-ctl .pts li { display: grid; grid-template-columns: 22px 1fr; gap: 10px; color: var(--ink-2); }
  .ag-ctl .pts svg { width: 18px; height: 18px; margin-top: 4px; fill: none; stroke: var(--clay-hover); stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
  .ag-crew { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 10px; padding: 14px 0 10px; }
  .ag-crew a { border-radius: 16px; background: var(--white); box-shadow: inset 0 0 0 1px var(--line), 0 18px 30px -26px rgba(46,41,38,.6); text-align: center; overflow: hidden; transform: rotate(var(--r)); transition: transform .35s var(--ease); }
  .ag-crew a:hover { transform: translateY(-8px); }
  .ag-crew .strap { display: block; height: 26px; background: var(--ivory-3); position: relative; }
  .ag-crew .strap::after { content: ""; position: absolute; left: 50%; top: 10px; width: 30px; height: 6px; margin-left: -15px; border-radius: 9px; background: var(--white); }
  .ag-crew a:hover .strap { background: var(--clay); }
  .ag-crew img { display: block; width: 72px; height: 72px; margin: 16px auto 10px; border-radius: 50%; object-fit: cover; background: var(--ivory-2); }
  .ag-crew b { display: block; font-weight: 600; } .ag-crew small { display: block; padding: 0 8px 18px; color: var(--ink-3); font-size: 13.5px; }
  .ag-price { display: flex; justify-content: space-between; align-items: center; gap: 20px; flex-wrap: wrap; margin-top: 20px; padding: 20px 26px; border-radius: 18px; background: var(--ivory-2); }
  .ag-price b { font-weight: 600; }
  .ag .faq { padding: 120px 0 0; }
  .ag-end { margin: 120px auto 110px; }
  .ag-end > div { display: grid; grid-template-columns: 1fr 380px; align-items: end; gap: 30px; border-radius: 32px; background: var(--clay-bg); padding: 0 56px; overflow: hidden; }
  .ag-end .copy { padding: 70px 0; align-self: center; }
  .ag-end p { margin: 14px 0 26px; font-size: 18px; color: var(--ink-2); max-width: 44ch; }
  .ag-end .ag-go { justify-content: flex-start; }
  .ag-end img { display: block; width: 100%; height: auto; margin-top: 36px; }
  @media (max-width: 1080px) {
    .ag-badge { left: 16px; width: 178px; } .ag-stage .uc-scene { margin-right: 0; width: 80%; }
    .ag-does { grid-template-columns: 1fr 1fr; } .ag-slack, .ag-ctl { grid-template-columns: minmax(0, 1fr); gap: 34px; }
    .ag-crew { display: flex; overflow-x: auto; margin: 0 -16px; padding: 14px 16px 26px; } .ag-crew a { flex: 0 0 138px; }
    .ag-week .row { grid-template-columns: 220px repeat(5, minmax(0, 1fr)); }
  }
  @media (max-width: 760px) {
    .ag-sec, .ag .faq { padding-top: 84px; }
    .ag-stage { border-radius: 24px; padding: 6px 0 44px; } .ag-stage .uc-scene { width: 100%; }
    .ag-badge { position: static; width: auto; margin: 8px 14px 0; transform: none; display: block; } .ag-badge .strap, .ag-badge dl { display: none; }
    .ag-badge .in { display: grid; grid-template-columns: 52px 1fr; column-gap: 12px; align-items: center; padding: 12px 14px; }
    .ag-badge img.me { width: 52px; height: 52px; margin: 0; grid-row: 1 / 3; } .ag-badge b.n { text-align: left; font-size: 18px; align-self: end; } .ag-badge .r { text-align: left; margin: 0; align-self: start; }
    .ag-toast .uc-mini, .ag-pills a:nth-child(n+9):not(.all) { display: none; }
    .ag-app { grid-template-columns: minmax(0, 1fr); } .ag-list { display: flex; overflow-x: auto; border-right: 0; border-bottom: 1px solid var(--line); } .ag-list button { flex: 0 0 210px; }
    .ag-pane { padding: 18px 14px; min-height: 0; } .ag-msg { grid-template-columns: minmax(0, 1fr); } .ag-msg > img { display: none; }
    .ag-does { grid-template-columns: minmax(0, 1fr); gap: 12px; } .ag-do { padding: 16px 20px 20px; } .ag-do .fig { max-width: 124px; }
    .ag-week .row { grid-template-columns: repeat(5, minmax(0, 1fr)); } .ag-week .row > :first-child { grid-column: 1 / -1; padding: 12px 14px 4px; } .ag-week .days > :first-child { display: none; }
    .ag-week .row > * { border-left: 0; padding: 6px 4px 12px; } .ag-week .days > * { padding: 10px 4px; text-align: center; } .ag-slot { padding: 6px 4px; font-size: 11.5px; justify-content: center; text-align: center; } .ag-slot svg { display: none; }
    .sl-win { grid-template-columns: minmax(0, 1fr); } .sl-side { display: none; } .sl-main { padding: 0 16px 6px; min-height: 0; }
    .ag-rules li { grid-template-columns: 24px 1fr; } .ag-rules li .ag-pill { grid-column: 2; justify-self: start; }
    .ag-end > div { grid-template-columns: minmax(0, 1fr); padding: 0 24px; gap: 0; } .ag-end .copy { padding: 40px 0 0; } .ag-end img { max-width: 260px; margin: 24px auto 0; }
  }
  @media (prefers-reduced-motion: reduce) { .ag-slot { opacity: 1; transform: none; transition: none; } }
"""

JS = """(() => {
  const $ = (q, from = document) => from.querySelector(q), all = (q, from = document) => [...from.querySelectorAll(q)];
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  // The news under the statue takes turns.
  const news = all(".ag-toast > a");
  let n = 0;
  if (!still && news.length > 1) setInterval(() => { news[n].classList.remove("on"); n = (n + 1) % news.length; news[n].classList.add("on"); }, 4200);
  // The week fills in when it scrolls into view.
  new IntersectionObserver((seen, io) => seen.forEach((e) => { if (e.isIntersecting) { e.target.classList.add("in"); io.disconnect(); } }), { threshold: 0.3 }).observe($(".ag-week"));
  // The jobs play by themselves while they are on screen, until someone picks one or presses Pause.
  const app = $(".ag-app"), tabs = all("[role=tab]", app), panes = all(".ag-pane", app), pause = $("#ag-pause");
  const show = (i) => { tabs.forEach((t, k) => { t.setAttribute("aria-selected", String(k === i)); t.tabIndex = k === i ? 0 : -1; panes[k].hidden = k !== i; }); };
  const auto = (on) => { app.classList.toggle("auto", on); pause.textContent = on ? "Pause" : "Play"; };
  tabs.forEach((t, i) => {
    t.addEventListener("click", () => { auto(false); show(i); });
    t.addEventListener("animationend", () => show((i + 1) % tabs.length));
    t.addEventListener("keydown", (e) => {
      const to = { ArrowDown: i + 1, ArrowRight: i + 1, ArrowUp: i - 1, ArrowLeft: i - 1 }[e.key];
      if (to === undefined) return;
      e.preventDefault(); auto(false); const k = (to + tabs.length) % tabs.length; show(k); tabs[k].focus();
    });
  });
  pause.addEventListener("click", () => auto(!app.classList.contains("auto")));
  pause.hidden = still || tabs.length < 2;
  if (!pause.hidden) new IntersectionObserver(([e], io) => { if (e.isIntersecting) { auto(true); io.disconnect(); } }, { threshold: 0.4 }).observe(app);
  const hold = (on) => () => app.classList.toggle("held", on);
  app.addEventListener("pointerenter", hold(true)); app.addEventListener("pointerleave", hold(false));
  app.addEventListener("focusin", (e) => { if (e.target.matches(":focus-visible")) auto(false); });
  all(".ag-card .a button").forEach((b) => b.addEventListener("click", () => { auto(false); const a = b.parentElement; a.textContent = b.dataset.say; a.tabIndex = -1; a.focus(); }));
  // Ask me first, or autopilot: the rules that change say so.
  const sw = all(".ag-sw button");
  sw.forEach((b, i) => b.addEventListener("click", () => {
    sw.forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    all(".ag-pill[data-auto]").forEach((p) => { p.classList.toggle("auto", i === 1); p.textContent = i ? p.dataset.auto : p.dataset.ask; });
  }));
})();"""

SVG = {
    "gift": '<rect x="4" y="10" width="16" height="10" rx="1.5"/><path d="M3 7h18v3H3zM12 7v13M12 7c-4 0-5-4-2.500-4S12 7 12 7s0-4 2.500-4S16 7 12 7"/>'.replace("2.500", "2.5"),
    "card": '<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M3 10h18M4 4l16 16"/>',
    "shield": '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M9 12l2 2 4-4"/>',
    "read": '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    "hand": '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-7 8-7s8 3 8 7"/>',
    "bolt": '<path d="M13 3L5 14h6l-1 7 8-11h-6z"/>',
    "pen": '<path d="M4 20l1-4L16 5l3 3L8 19z"/>',
}
CHECK = bs.CHECK
DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri"]


def svg(name):
    return f'<svg viewBox="0 0 24 24" aria-hidden="true">{SVG[name]}</svg>'


def apps_of(p):
    return (p["apps"] + p["sees"])[:3]


def mark(a_or_icon):
    """An app's logo, or one of the line icons above."""
    return svg(a_or_icon) if a_or_icon in SVG else U.logo(a_or_icon, 22)


def pane(p, i, name):
    """One sample job as a chat: what the owner asked, the answer, the list and the first draft."""
    r = p["rows"]
    rows = "".join(f'<li{"" if x["app"] else " class=\"no\""}>{U.logo(x["app"], 22) if x["app"] else ""}<span><b>{esc(x["name"])}</b><small>{esc(x["why"])}</small></span><em>{esc(x["value"])}</em></li>' for x in r)
    sends = p["label"].startswith("Draft") and p["sends"]
    pill = '<span class="ag-pill">Needs your OK</span>' if sends else '<span class="ag-pill read">For you to read</span>'
    act = f'<div class="a"><button type="button" data-say="Approved. This is only a sample, so nothing was sent.">Approve</button><button type="button" data-say="{esc(p["skip"])}">Skip</button></div>' if sends else ""
    return f'''<div class="ag-pane" role="tabpanel" id="ag-pane-{i}" aria-labelledby="ag-tab-{i}"{" hidden" if i else ""}>
          <div class="ag-you">{esc(p["asked"])}</div>
          <div class="ag-msg">{U.face(name, 36)}<div><span class="who">{name}</span><p>{esc(p["answer"])}</p>
            <ul class="ag-rows">{rows}</ul>
            <div class="ag-card"><div class="h"><span>{esc((p["label"] if sends else "") + r[0]["to"])}</span>{pill}</div><div class="d">{esc(r[0]["draft"])}</div>{act}</div></div></div>
        </div>'''


def week(a):
    """The jobs that repeat, on Monday to Friday. A row is a use case page, or (name, note, five cells, apps)."""
    out, k = "", 0
    for job in a["week"]:
        if isinstance(job, str):
            p = U.BY_SLUG[job]
            day, at = p["when"].split(", ")
            assert p["freq"] in ("daily", "weekly"), f"{job} doesn't repeat"
            on = next((i for i, d in enumerate(DAYS) if day.startswith(d)), 0)
            name, apps = f'<a href="/use-cases/{job}/"><b>{esc(p["name"])}</b></a>', apps_of(p)
            note = "Every weekday" if p["freq"] == "daily" else f"Every {['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'][on]}"
            cells = [at if p["freq"] == "daily" or i == on else "" for i in range(5)]
            big = p["freq"] == "weekly"
        else:
            title, note, cells, apps = job
            name, big = f"<b>{esc(title)}</b>", True
        slots = ""
        for c in cells:
            k += 1
            slots += "<div>" + (f'<span class="ag-slot{" big" if big else ""}" style="--k:{k}">{CHECK}{esc(c)}</span>' if c else "") + "</div>"
        out += f'<div class="row"><div class="job"><span>{name}<small>{esc(note)}</small></span>{U.mini(apps[:3])}</div>{slots}</div>'
    return f'<div class="ag-week"><div class="row days"><div>{a["week_label"]}</div>{"".join(f"<div>{d}</div>" for d in DAYS)}</div>{out}</div>'


def page(a):
    from build_pricing import DAYS as FREE_DAYS, STARTER
    n, title, role, slug = next(x[1:] for x in TEAM if x[0] == a["key"])
    he, his = a["pronouns"]
    He = he.capitalize()
    jobs = [U.BY_SLUG[s] for s in a["demo"]]
    assert all(p["who"] == n for p in jobs), f"a sample job isn't {n}'s"
    path = f"/{SECTION}/{slug}/"
    crumb, trail = U.crumbs([("Home", "/"), ("AI team", "/#team"), (f"{n} {title}", path)])
    app = {"@context": "https://schema.org", "@type": "Service", "name": f"{n} {title}", "serviceType": a["service_type"], "provider": {"@type": "Organization", "name": "Morning Telos", "url": U.SITE + "/"}, "url": U.SITE + path, "audience": {"@type": "BusinessAudience", "audienceType": "Small business owners"}}
    head = U.head_for(a["title"], a["desc"], path, [U.faq_schema(a["faqs"]), trail, app])
    fig_css = "\n".join(x for x in U.CSS.split("\n") if re.match(r"\s*(\.fig|\.uc-scene|\.logo|\.tile|\.s-)", x))
    head = head.replace(f"<style>{U.CSS}</style>", f"<style>{CSS}{fig_css}</style>")
    l1, l2 = a["h1"]
    stage = dict(jobs[0], who=n, apps=[x for x in a["stage"] if x in U.LOGO], sees=[x for x in a["stage"] if x not in U.LOGO])
    # Three tiles are lit, as if in use right now.
    scene = U.scene(stage).replace(f'data-scene="{len(a["stage"])}"', f'data-scene="{min(3, len(a["stage"]))}"')
    facts = "".join(f"<span>{svg(i)}{t}</span>" for i, t in [("gift", f"Free for {FREE_DAYS} days"), ("card", "No card needed"), ("shield", a["safe"])])
    news = "".join(f'<a href="/use-cases/{p["slug"]}/"{" class=\"on\"" if i == 0 else ""}><img class="me" src="/img/team/{a["key"]}-face.webp" alt="" width="38" height="38"><span class="t"><b>{esc(t)}</b><small>{esc(s)}</small></span>{U.mini(apps_of(p))}</a>' for i, (p, (t, s)) in enumerate(zip(jobs, a["news"])))
    badge = f'''<aside class="ag-badge"><div class="strap">Your business</div><div class="in"><img class="me" src="/img/team/{a["key"]}-face.webp" alt="" width="84" height="84"><b class="n">{n}</b><span class="r">AI {a["role_long"]}</span>
        <dl><div><dt>Reports to</dt><dd>You</dd></div><div><dt>Works in</dt><dd>{"".join(U.logo(x) for x in a["works"][:5])}</dd></div><div><dt>Says</dt><dd>&ldquo;{a["says"]}&rdquo;</dd></div></dl></div></aside>'''
    belt = "".join(f"<span>{U.logo(x, 22)}{esc(x)}</span>" for x in a["works"])
    tabs = "".join(f'<button type="button" role="tab" id="ag-tab-{i}" aria-controls="ag-pane-{i}" aria-selected="{"false" if i else "true"}" tabindex="{-1 if i else 0}"><b>{esc(p["name"])}</b><small>{esc(p["when"])}{U.mini(apps_of(p))}</small></button>' for i, p in enumerate(jobs))
    panes = "".join(pane(p, i, n) for i, p in enumerate(jobs))
    does = "".join(f'<div class="ag-do">{U.figure(f)}<h3>{t}</h3><p>{d}</p>{U.mini(apps)}</div>' for f, t, d, apps in a["does"])
    assert len({x[0] for x in a["does"]}) == 6, f"{n}'s drawings repeat"
    mine = [p for p in U.PAGES if p["who"] == n]
    pills = "".join(f'<a href="/use-cases/{p["slug"]}/">{"".join(U.logo(x, 18) for x in apps_of(p)[:2])}{esc(p["name"])}</a>' for p in mine[:14])
    pills += f'<a class="all" href="/use-cases/">Browse all {len(U.PAGES)} jobs →</a>'
    q = U.BY_SLUG[a["slack"]]
    lines = "".join(f'<li><b>{esc(r["name"])}</b>: {esc(r["value"])}</li>' for r in q["rows"])
    mk = re.search(r'<span class="mark".*?</span>', head, re.S)[0]
    PILL = {"ask": '<span class="ag-pill" data-ask="Asks you first" data-auto="Does it for you">Asks you first</span>', "read": '<span class="ag-pill read">Only reads</span>', "you": '<span class="ag-pill">Always goes to you</span>', "draft": '<span class="ag-pill read">Writes a draft</span>', "never": '<span class="ag-pill read">Never</span>', "always": '<span class="ag-pill">Always asks you first</span>'}
    rules = "".join(f"<li>{mark(i)}<span>{t}</span>{PILL[k]}</li>" for i, t, k in a["rules"])
    switch = '<div class="ag-sw"><button type="button" aria-pressed="true">Ask me first</button><button type="button" aria-pressed="false">Autopilot</button></div>' if any(k == "ask" for *_, k in a["rules"]) else ""
    points = "".join(f"<li>{CHECK}<span>{x}</span></li>" for x in a["points"])
    i0 = [x[0] for x in TEAM].index(a["key"])
    crew = "".join(f'<a href="/{SECTION}/{s}/" style="--r:{[-3, 2, -1.5, 1.5, -2, 2.5, -1][i]}deg"><span class="strap"></span><img src="/img/team/{k}-face.webp" alt="" width="72" height="72" loading="lazy"><b>{m}</b><small>{r}</small></a>' for i, (k, m, _, r, s) in enumerate(TEAM[i0 + 1:] + TEAM[:i0]))
    pose, w, h = a["pose"]
    return head + f"""<main id="top" class="ag">
  <section class="ag-hero"><div class="wrap">
    {crumb}
    <h1>{l1} <span class="clay">{l2}</span></h1>
    <p class="lead">{a["lead"]}</p>
    <div class="ag-go"><a class="btn btn-dark btn-lg" href="{SIGN_UP}">Hire {n} free <span class="arr">→</span></a><a class="btn btn-ghost btn-lg" href="#work">See {his} work</a></div>
    <div class="ag-facts">{facts}</div>
    <div class="ag-stage">{badge}{scene}<div class="ag-toast">{news}</div></div>
  </div></section>
  <section class="ag-belt wrap"><p>{a["works_line"]}</p><div>{belt}</div></section>
  <section class="ag-sec wrap" id="work">
    <div class="head"><h2 class="big">{a["work_head"]}</h2><p class="lead">{a["work_lead"]}</p></div>
    <div class="ag-app"><div class="ag-list" role="tablist" aria-label="{n}&rsquo;s sample jobs">{tabs}</div><div>{panes}</div></div>
    <div class="ag-under"><span>These are samples. The names and numbers are made up.</span><button type="button" id="ag-pause" hidden>Pause</button></div>
  </section>
  <section class="ag-sec wrap">
    <div class="head"><h2 class="big">{a["does_head"]}</h2></div>
    <div class="ag-does">{does}</div>
    <h3 class="ag-h3">{"Try one of these today" if len(mine) < 14 else f"{len(mine)} jobs {he} can start today"}</h3><div class="ag-pills">{pills}</div>
  </section>
  <section class="ag-sec wrap">
    <div class="head"><h2 class="big">{a["week_head"]}</h2><p class="lead">{a["week_lead"]}</p></div>
    {week(a)}
  </section>
  <section class="ag-sec wrap"><div class="ag-slack">
    <div><h2 class="big">Ask {a["him"]} from Slack.</h2><p class="lead" style="margin-top:14px">You don&rsquo;t have to open another app. Send a message the way you would to anyone on your team.</p>
      <ul class="ag-ways">
        <li><span class="ic">{U.logo("Slack", 24)}</span><span><b>Slack</b><small>Mention Morning Telos in a channel, or send a direct message.</small></span></li>
        <li><span class="ic">{mk}</span><span><b>Morning Telos</b><small>Chat with {n} and see every draft waiting for you.</small></span></li>
        <li><span class="ic two">{U.logo("Claude", 17)}{U.logo("ChatGPT", 17)}</span><span><b>Claude and ChatGPT</b><small>Reach your team from the AI app you already use.</small></span></li>
      </ul></div>
    <div class="sl-win"><div class="sl-side"><b>{U.logo("Slack", 18)}Your shop</b><span># general</span><span class="on"># {a["channel"]}</span><span># random</span></div>
      <div class="sl-main"><div class="top"># {a["channel"]}</div>
        <div class="sl-m"><span class="av">You</span><div><b>You</b><time>{q["when"].split(", ")[1]}</time><br><i class="at">@Morning Telos</i> {esc(q["asked"])}</div></div>
        <div class="sl-m"><span class="av">{mk}</span><div><b>Morning Telos</b><time>{q["when"].split(", ")[1]}</time><br><b>{n}:</b> {esc(q["answer"])}<ul>{lines}</ul></div></div>
      </div></div>
  </div></section>
  <section class="ag-sec wrap"><div class="ag-ctl">
    <div class="ag-rules"><div class="h"><span>{U.face(n, 34)}{n}</span>{switch}</div><ul>{rules}</ul></div>
    <div><h2 class="big">{a["ctl_head"]}</h2><p class="lead" style="margin-top:14px">{a["ctl_lead"]}</p><ul class="pts">{points}</ul></div>
  </div></section>
  <section class="ag-sec wrap" id="team">
    <div class="head"><h2 class="big">{n} comes with seven coworkers.</h2></div>
    <div class="ag-crew">{crew}</div>
    <div class="ag-price"><span><b>You get all eight for ${STARTER["price"]} a month.</b> Everyone at your business can use them.</span><a class="btn btn-ghost" href="/pricing/">See pricing</a></div>
  </section>
{bs.faq_block(f"Questions about {n}", a["faqs"])}  <section class="ag-end wrap"><div>
    <div class="copy"><h2 class="big">Give {n} a first job today.</h2><p>{a["final"]}</p><div class="ag-go"><a class="btn btn-dark btn-lg" href="{SIGN_UP}">Hire {n} free <span class="arr">→</span></a><a class="btn btn-ghost btn-lg" href="/book/">Book a call</a></div></div>
    <img src="/img/team/{pose}.webp" alt="{n} {title}" width="{w}" height="{h}" loading="lazy">
  </div></section>
""" + bs.FOOTER.replace("</body>", f'<script>{JS}</script>\n<script src="/assets/figures.js" defer></script>\n</body>')


def built():
    """Every teammate's page by its folder in site/ai-employees."""
    return {next(x[4] for x in TEAM if x[0] == a["key"]): page(a) for a in AGENTS}


def sitemap(urls):
    sm = ROOT / "sitemap.xml"
    x = sm.read_text()
    add = ''.join(f'  <url><loc>{u}</loc></url>\n' for u in urls if u not in x)
    if add:
        sm.write_text(x.replace("</urlset>", add + "</urlset>"))


if __name__ == "__main__":
    out = built()
    for slug, text in out.items():
        f = ROOT / SECTION / slug / "index.html"
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_text(text)
    sitemap([f"{U.SITE}/{SECTION}/{s}/" for s in out])
    print("wrote", len(out), "pages")
