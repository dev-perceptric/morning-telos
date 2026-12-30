#!/usr/bin/env python3
"""Builds the how-to library (site/how-to/): a guide for each job and app in scripts/pages/howtos.py, guides for using
each app from Claude and ChatGPT, and the page that lists them. Usage: python3 scripts/build_howto.py"""
import html
import re
import sys
import pathlib
import urllib.parse

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import build_service as B  # noqa: E402
import build_solutions as S  # noqa: E402
import build_use_case as U  # noqa: E402
from build_agent import sitemap  # noqa: E402
from pages.app_demos import SHOW  # noqa: E402
from pages.app_more import MORE  # noqa: E402
from pages.howtos import HOWTOS, RECIPES  # noqa: E402

esc, logo = S.esc, S.logo
UPDATED = "December 30, 2026"
HOME = [("Home", "/"), ("How-to guides", "/how-to/")]
# Where each assistant adds a connector, from its own help center (support.claude.com article 11175166 and
# help.openai.com article 12584461, both read on the date above).
CLAUDE_DOCS = "https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp"
OPENAI_DOCS = "https://help.openai.com/en/articles/12584461-developer-mode-and-mcp-apps-in-chatgpt"
AI = {
    "Claude": dict(
        logo="claude", where="Works on Claude\u2019s Free, Pro, Max, Team and Enterprise plans.",
        plans="Every plan has custom connectors. The Free plan has room for one, and Telos counts as one however many apps you connect. On Team and Enterprise, an owner adds it first, under Organization settings, Connectors.",
        add=("Add Telos to Claude", 'Open <a href="https://claude.ai/customize/connectors">Connectors in Claude</a>, choose Add, then Add custom connector. Paste the address below, choose Continue, then Add.', S.ADDRESS),
        ask="Start a new chat. Choose the + button, then Connectors, and check that Telos is on. Then ask.", docs=CLAUDE_DOCS, maker="Anthropic"),
    "ChatGPT": dict(
        logo="openai", where="Works in ChatGPT on the web, on Business, Enterprise and Edu plans.",
        plans="OpenAI offers custom MCP servers on Business, Enterprise and Edu, in ChatGPT on the web. On Business, an admin or owner adds it. Plans change, so it helps to check OpenAI\u2019s help page if yours isn\u2019t listed.",
        add=("Add Telos to ChatGPT", 'Open <a href="https://chatgpt.com/plugins">Plugins in ChatGPT</a>, choose the plus button, then Add custom MCP server. Name it Telos and paste the address below. Read the risk note, tick the box and choose Create as a plugin.', S.ADDRESS),
        ask="Install the new plugin and start a new chat. Type @, pick Telos, then ask.", docs=OPENAI_DOCS, maker="OpenAI"),
}
AI_LOGO = {"Claude": "Claude", "ChatGPT": "OpenAI"}


def demo_of(name):
    """The sample chat of an app: who asks, the question, the answer, its rows and three more questions."""
    if name in SHOW:
        who, ask, answer, rows, _, _, tries = SHOW[name]
    else:
        who, ask, answer, rows, _, tries = MORE[name]
    return who, ask, answer, rows, tries


def hero(crumb, marks, h1, lead, scene, label, note):
    return f'''  <section class="so-app hw-top"><div class="wrap"><div>{crumb}<p class="so-mark" aria-hidden="true">{marks}</p><h1>{h1}</h1><p class="lead">{lead}</p>{S.ctas(("See the steps", "#steps"))}<p class="hero-note">{note}</p></div>
    <div class="scene" role="img" aria-label="{html.escape(label)}">{scene}</div></div></section>
'''


def notes(items):
    """Three short notes side by side: what to check, a tip and the honest part."""
    return '  <section class="sec so-tint"><div class="wrap hw-notes">' + "".join(f"<div><h2>{esc(t)}</h2><p>{esc(x)}</p></div>" for t, x in items) + "</div></section>\n"


def asks_block(title, tries, lead=""):
    li = "".join(f'<li><a href="{S.ASK.format(urllib.parse.quote(q))}">{esc(q)}{S.ARROW}</a></li>' for q in tries)
    return f'  <section class="sec"><div class="wrap hw"><h2 class="big">{esc(title)}</h2>{f"<p class=\'lead\'>{lead}</p>" if lead else ""}<div class="asks hw-asks"><ul>{li}</ul></div></div></section>\n'


def uses_block(app, reads, writes):
    li = lambda names: "".join(f"<li>{S.TICK}{esc(n)}</li>" for n in names)
    lists = f'<div class="acts-l"><h3>Reads</h3><p>These run as soon as you ask.</p><ul>{li(reads)}</ul></div>'
    if writes:
        lists += f'<div class="acts-l"><h3>Changes</h3><p>Each one waits for your approval, until you choose autopilot.</p><ul>{li(writes)}</ul></div>'
    return f'''  <section class="sec"><div class="wrap"><h2 class="big mid">What Telos uses in {esc(app)}</h2><div class="acts-g{"" if writes else " one"}">{lists}</div>
    <p class="more mid"><a href="/integrations/{S.slug_of(app)}/#actions">See every {esc(app)} action</a></p></div></section>
'''


def recipe(p):
    r, app, put = p["r"], p["app"], p["put"]
    f = lambda s: re.sub(r"\{(a|b|c|app)\}", lambda m: put[m[1]], s)
    path = f"/how-to/{p['slug']}/"
    prompt, answer, tries = f(r["prompt"]), f(r["answer"]), [f(t) for t in r["vary"]]
    rows = [(app, f(t), f(n), f(g)) for t, n, g in r["rows"]]
    who = list(S.FACES)[p["n"] % 6]
    short = r["title"].removeprefix("How to ").format(app=app)
    ask = short[0].upper() + short[1:].removesuffix(" with AI") + "."
    repeat = r["days"]
    steps = [(f"Connect {app}", f"In Telos, open Integrations, pick {esc(app)} and sign in. It takes a minute or two, and you only do it once."),
             ("Paste this message into a chat", "Swap anything in [brackets] for your own details. Send it as it is the first time, and change it once you\u2019ve seen the result." if "[" in prompt else "Send it as it is the first time. Once you\u2019ve seen the result, change any part that doesn\u2019t fit.", prompt),
             ("Check the answer", esc(f(r["check"])))]
    steps.append(("Make it repeat", f"Happy with it? Say \u201cdo this {repeat}\u201d. Telos sets it up as an automation, and you turn it on.") if repeat else ("Approve the result" if p["writes"] else "Ask for the next step", "You see exactly what will be saved. Approve it, or say what to change and Telos tries again." if p["writes"] else "The chat remembers what it found, so you can keep going. Ask it to write the email, make the task or save a note."))
    faqs = [(f(q), f(a)) for q, a in r["faqs"]] + [
        (f"Can I do this in Claude or ChatGPT?", f"Yes. Add Telos as a connector there, then paste the same message and start it with \u201cAsk Telos\u201d. Changes still wait for your approval in Telos."),
        ("What does it cost?", S.COST_APP.replace("It\u2019s included in every plan. ", ""))]
    lead = f(r["lead"])
    desc = f"{p['title']}: the message to copy, what to check and how to make it repeat. Free to try for 14 days."
    title = f"{p['title']} | Morning Telos"
    h, crumb = S.head(title if len(title) <= 66 else p["title"], desc, path, HOME + [(r["topic"], f"/how-to/#{S.slug_of(r['topic'])}"), (p["title"], path)], faqs)
    chat = S.chat("", who, ask, answer, rows, None, True)
    same = [q for q in HOWTOS if q["r"] is r and q is not p][:6]
    others = [q for q in S.GUIDES[app] if q is not p]
    more = (others + same)[:6]
    return h + '<main id="top" class="so">\n' + hero(crumb, logo(app, 44), esc(p["title"]), esc(lead), chat, f"Sample chat. {who} asks: {ask} Telos answers: {answer}", f"Updated {UPDATED}. The names and numbers in the sample are made up.") + \
        S.steps_block(f"{esc(short[0].upper() + short[1:])}, step by step", steps) + notes([("A tip", f(r["tip"])), ("Good to know", f(r["honest"]))]) + uses_block(app, p["reads"], p["writes"]) + \
        asks_block("Make it fit your team", tries, "Add one of these to the message, or send it as a follow-up.") + \
        (S.ai_block(app) if app in S.AI_APPS else "") + S.faq(f"Questions about this guide", faqs) + \
        (f'  <section class="sec"><div class="wrap"><h2 class="big mid">More guides like this</h2><div class="tiles">{"".join(map(S.guide_tile, more))}</div><p class="more mid"><a href="/how-to/">See all guides</a></p></div></section>\n' if more else "") + \
        B.final(f"Connect {esc(app)}, paste the message and see what comes back.") + S.SCRIPTS + B.FOOTER


def connect(app, who):
    """Using one app from Claude or ChatGPT."""
    d, x = AI[who], S.actions_of(app)
    slug = f"connect-{S.slug_of(app)}-to-{who.lower()}"
    path, title = f"/how-to/{slug}/", f"How to connect {app} to {who}"
    face, ask, answer, rows, tries = demo_of(app)
    reads = [n for n in x["read"]["names"]][:6]
    writes = [n for n in x["write"]["names"] if re.search(S.MAKE, n, re.I)][:6]
    n = x["read"]["n"] + x["write"]["n"]
    lead = f"Add Telos to {who} as a connector, and connect {app} in Telos. Then you can ask {who} about your {app} account, and Telos does the work behind it."
    steps = [(f"Connect {app} to Telos", f'<a href="{S.SIGN_UP}">Start free</a>, open Integrations, pick {esc(app)} and sign in.'),
             d["add"],
             ("Sign in and pick your workspace", f"{who} opens a Telos page. Sign in there and choose the workspace to use. {who} only sees what you can see in it."),
             ("Ask your first question", d["ask"], f"Ask Telos: {ask}"),
             ("Approve changes in Telos", f"Reading happens right away. When a request from {who} would change something, it waits under Approvals in Telos, even if you use autopilot for other work.")]
    direct = f"{who} also has its own connectors for some popular apps, and they\u2019re a fine choice if you only need one. Telos helps when a job touches several apps, or when you want one place to approve changes."
    faqs = [(f"Can {who} read my {app} account?", f"With Telos added, yes. {who} asks Telos, and Telos reads {app} with the sign-in you gave it. It can use {n} {app} actions."),
            (f"Can {who} change things in {app}?", (f"It can ask for changes, like {S.quoted(writes[:2])}. " if writes else f"For {app}, Telos mostly reads. ") + "Each change waits for your approval in Telos first."),
            (f"Which {who} plans does this work on?", d["plans"]),
            (f"Does {who} have its own {app} connector?", direct),
            ("Is my password shared?", f"You sign in on {app}\u2019s own page and on Telos\u2019s own page. {who} never gets either password, and you can disconnect at any time."),
            ("What does it cost?", S.COST_APP.replace("It\u2019s included in every plan. ", "") + f" Your {who} plan is separate.")]
    desc = f"Connect {app} to {who} in five steps. Ask about your {app} data in chat, and approve each change before it happens."
    full = f"{title} | Morning Telos"
    h, crumb = S.head(full if len(full) <= 66 else title, desc, path, HOME + [(f"{app} in {who}", path)], faqs)
    other = "ChatGPT" if who == "Claude" else "Claude"
    chat = S.chat("", face, ask, answer, rows, None, True).replace("<b>Telos</b></p>", f"<b>Telos in {who}</b></p>", 1)
    marks = f'{logo(app, 44)}<i class="hw-link"></i>{logo(AI_LOGO[who], 44)}'
    near = [a for a in S.AI_APPS if S.NAMED[a]["group"] == S.NAMED[app]["group"]]
    i = near.index(app)
    near = [a for a in near[i + 1:] + near[:i]][:5]
    tile = lambda a, w: f'<a class="so-tile" href="/how-to/connect-{S.slug_of(a)}-to-{w.lower()}/">{logo(a, 34)}<span><b>Connect {esc(a)} to {w}</b><small>{esc(S.NAMED[a]["group"])}</small></span></a>'
    return h + '<main id="top" class="so">\n' + hero(crumb, marks, esc(title), esc(lead), chat, f"Sample chat. {face} asks: {ask} Telos answers: {answer}", f"{d['where']} Updated {UPDATED}.") + \
        S.steps_block(f"Connect {esc(app)} to {who} in five steps", steps, f'The menu names come from <a href="{d["docs"]}">{d["maker"]}\u2019s help page</a>. They sometimes move, so look for the closest match.') + \
        uses_block(app, reads, writes) + asks_block(f"Questions to ask {who} about {app}", tries) + S.guides_block(app) + S.faq(f"Questions about {esc(app)} and {who}", faqs) + \
        f'  <section class="sec"><div class="wrap"><h2 class="big mid">Connect more apps to {who}</h2><div class="tiles">{tile(app, other)}{"".join(tile(a, who) for a in near)}</div><p class="more mid"><a href="/how-to/use-telos-in-{who.lower()}/">See every app for {who}</a></p></div></section>\n' + \
        B.final(f"Connect {esc(app)} once, and ask about it wherever you already chat.") + S.SCRIPTS + B.FOOTER


def every_app(who):
    return '<div class="hw-apps">' + "".join(f'<a href="/how-to/connect-{S.slug_of(a)}-to-{who.lower()}/">{logo(a, 22)}{esc(a)}</a>' for a in S.AI_APPS) + "</div>"


def assistant(who):
    """Using Telos, and every app in it, from Claude or ChatGPT."""
    d = AI[who]
    path, title = f"/how-to/use-telos-in-{who.lower()}/", f"How to use Telos in {who}"
    n = len(S.AI_APPS)
    steps = [("Connect your apps to Telos", f'<a href="{S.SIGN_UP}">Start free</a>, open Integrations and sign in to the apps you use most. One is enough to begin.'),
             d["add"], ("Sign in and pick your workspace", f"{who} opens a Telos page. Sign in and choose the workspace. {who} only sees what you can see in it."),
             ("Ask for something real", d["ask"], "Ask Telos: what needs me today across my email, calendar and deals?"),
             ("Approve the work", f"Say \u201cshow my approvals\u201d in {who}, or open Approvals in Telos. Nothing that came from {who} changes an app before you approve it.")]
    faqs = [(f"Which {who} plans does this work on?", d["plans"]),
            (f"What can I ask Telos in {who}?", "Anything you\u2019d ask in Telos: questions about your apps, drafts, leads, meeting notes, your morning summary and routines you\u2019ve set up."),
            (f"Do I still need the Telos app?", f"You\u2019ll use it to connect apps, build automations and look after your team. Day to day, you can stay in {who} if you like it there."),
            ("What does my connection share?", f"{who} sends Telos your request and gets the answer back. It doesn\u2019t get your app passwords. The answer becomes part of your {who} chat, so {d['maker']}\u2019s privacy terms apply to it there."),
            ("How do I disconnect it?", f"Open Settings, Connected apps in Telos and remove {who}. You can also remove Telos in {who}.")]
    h, crumb = S.head(f"{title}: One Connector for {n} Apps", f"Add Telos to {who} once and work with {n} apps from one chat: Gmail, HubSpot, Slack, QuickBooks and more. Five steps, with approvals built in.", path, HOME + [(f"Telos in {who}", path)], faqs)
    rows = [("Gmail", "Rosa at Halden & Co", "Asks if Thursday still works", "Reply ready"), ("HubSpot", "Kite Studio", "$18,000, quiet for 9 days", "Follow up"), ("Google Calendar", "11am demo", "Overlaps with your team call", "Move one")]
    ask, answer = "Ask Telos what needs me today.", "Three things. The reply to Rosa is ready for your approval."
    chat = S.chat("", "Maya", ask, answer, rows, None, True).replace("<b>Telos</b></p>", f"<b>Telos in {who}</b></p>", 1)
    return h + '<main id="top" class="so">\n' + hero(crumb, f'<img class="face" src="/img/telos.webp" alt="" width="44" height="44"><i class="hw-link"></i>{logo(AI_LOGO[who], 44)}', esc(title), f"You already think in {who}. Add Telos as a connector, and the same chat can read your inbox, update your CRM and prepare your invoices, across {n} apps.", chat, f"Sample chat. Maya asks: {ask} Telos answers: {answer}", f"{d['where']} Updated {UPDATED}.") + \
        S.steps_block(f"Set up Telos in {who}", steps, f'The menu names come from <a href="{d["docs"]}">{d["maker"]}\u2019s help page</a>. They sometimes move, so look for the closest match.') + \
        notes([("One connector for everything", f"Adding a connector for each app gets long. Telos is one, and you choose in Telos which apps it can use."), ("Approvals stay with you", f"{who} can ask for a change, and a person says yes. That holds even for work you run on autopilot in Telos.")]) + \
        asks_block(f"Good things to ask in {who}", ["Sum up my last three customer calls and list what I promised.", "Which invoices are late, and who should I remind first?", "Write our weekly update from what the team finished."]) + \
        f'  <section class="sec so-tint" id="apps"><div class="wrap"><h2 class="big mid">{n} apps you can use in {who}</h2>{every_app(who)}</div></section>\n' + S.faq(f"Questions about Telos in {who}", faqs) + \
        B.final(f"Add one app, then ask {who} about it. You\u2019ll know in five minutes if it helps.") + S.SCRIPTS + B.FOOTER


def what_is_mcp():
    path, title = "/how-to/what-is-an-mcp-server/", "What is an MCP server?"
    faqs = [("Do I need to be technical to use one?", "Using one is copy, paste and sign in. Building one takes a developer, and you don\u2019t need to build anything to use Telos."),
            ("Is MCP only for Claude?", "Anthropic, the company behind Claude, created it as an open standard. ChatGPT, Cursor and other AI apps support it too."),
            ("Is it safe to connect my business apps?", "It depends on who runs the server and what it\u2019s allowed to do. Pick one you trust, sign in with your own account, and look for a way to approve changes."),
            ("What does MCP stand for?", "Model Context Protocol. A protocol is a set of rules that lets two programs understand each other.")]
    h, crumb = S.head("What Is an MCP Server? A Plain Guide | Morning Telos", "An MCP server lets AI apps like Claude and ChatGPT use your other tools. Learn how it works, what to check for safety and how to try one.", path, HOME + [(title, path)], faqs)
    steps = [("You ask in your AI app", "Say you type \u201cwhich invoices are late?\u201d in Claude. On its own, Claude can\u2019t see your books."),
             ("The AI app picks a tool", "Each MCP server hands the AI app a list of things it can do. Claude reads the list and picks the one that fits."),
             ("The server does the work", "The server signs in to your bookkeeping app with the access you gave it, finds the invoices and sends back the answer."),
             ("You get an answer you can use", "Claude writes it up in plain words. If you ask for a change, a careful server checks with you before anything happens.")]
    rows = [("QuickBooks", "Halden & Co", "$3,900, 21 days late", "Remind first"), ("QuickBooks", "Kite Studio", "$1,720, 9 days late", "Remind"), ("Gmail", "Reminder to Rosa", "Kind, four lines", "Draft ready")]
    ask, answer = "Which invoices are late?", "Two are late, $5,620 in all. I wrote a reminder for the first one."
    chat = S.chat("", "Grace", ask, answer, rows, None, True).replace("<b>Telos</b></p>", "<b>Telos in Claude</b></p>", 1)
    marks = f'{logo("Claude", 44)}<i class="hw-link"></i>{logo("OpenAI", 44)}'
    tiles = "".join(f'<a class="so-tile" href="{u}">{logo(l, 34)}<span><b>{t}</b><small>{s}</small></span></a>' for u, l, t, s in [("/how-to/use-telos-in-claude/", "Claude", "Use Telos in Claude", "Works on every Claude plan"), ("/how-to/use-telos-in-chatgpt/", "OpenAI", "Use Telos in ChatGPT", "For Business, Enterprise and Edu")])
    return h + '<main id="top" class="so">\n' + hero(crumb, marks, esc(title), "An MCP server is a bridge between an AI app and your other tools. It lets Claude or ChatGPT look things up and get work done in apps they can\u2019t reach on their own.", chat, f"Sample chat. Grace asks: {ask} Telos answers: {answer}", f"Updated {UPDATED}. The names and numbers in the sample are made up.") + \
        S.steps_block("How does an MCP server work?", steps, "Think of a hotel front desk. You ask one person, and they call the kitchen, the garage or housekeeping for you. Here\u2019s the same idea with a made-up shop owner who wants to know who hasn\u2019t paid.") + \
        notes([("What to check before you connect one", "Look at who runs it, which apps it can reach and whether it can change things. A server that asks before it sends or edits is a safer place to start."), ("When you don\u2019t need one", "If you mostly write and brainstorm, your AI app is already enough. MCP pays off once you\u2019re copying answers between the chat and your other tools.")]) + \
        f'  <section class="sec"><div class="wrap"><h2 class="big mid">Try one with your own apps</h2><p class="lead mid-l">Telos has an MCP server built in. You add one address to your AI app, and it can work with {len(S.AI_APPS)} apps you choose to connect.</p><div class="tiles two">{tiles}</div></div></section>\n' + \
        S.faq("Questions about MCP", faqs) + B.final("Connect one app and ask it a question from the AI app you already use.") + S.SCRIPTS + B.FOOTER


FIND = '''<script>
(() => {
  const box = document.getElementById('find'), none = document.getElementById('none'), parts = [...document.querySelectorAll('.hw-part')];
  const draw = () => {
    const words = box.value.toLowerCase().split(' ').filter(Boolean);
    let n = 0;
    parts.forEach(p => {
      let left = 0;
      p.querySelectorAll('li').forEach(li => { li.hidden = !words.every(w => li.dataset.w.includes(w)); if (!li.hidden) left++; });
      p.querySelectorAll('.hw-job').forEach(j => { const l = [...j.querySelectorAll('li')].some(li => !li.hidden); j.hidden = !l; });
      p.hidden = !left; n += left;
    });
    none.hidden = n > 0;
  };
  box.addEventListener('input', draw);
  box.value = new URLSearchParams(location.search).get('q') || '';
  draw();
})();
</script>
'''


def index(total):
    topics = {}
    for r in RECIPES:
        topics.setdefault(r["topic"], []).append(r)
    parts = ""
    for i, (topic, rs) in enumerate(topics.items()):
        jobs = ""
        for r in rs:
            got = [p for p in HOWTOS if p["r"] is r]
            name = re.sub(r"^How to |\s*(in|from|on|with|to|of)?\s*\{app\}('s)?", "", r["title"]).strip()
            li = "".join(f'<li data-w="{html.escape((p["title"] + " " + topic).lower())}"><a href="/how-to/{p["slug"]}/" aria-label="{html.escape(p["title"])}">{logo(p["app"], 20)}{esc(p["app"])}</a></li>' for p in got)
            jobs += f'<div class="hw-job"><h3>{esc(name[0].upper() + name[1:])}</h3><ul>{li}</ul></div>'
        parts += f'<section class="sec hw-part{" so-tint" if i % 2 else ""}" id="{S.slug_of(topic)}"><div class="wrap"><h2 class="big">{esc(topic)}</h2><div class="hw-jobs">{jobs}</div></div></section>\n'
    ai = "".join(f'<a class="so-tile" href="{u}">{logo(l, 34)}<span><b>{t}</b><small>{s}</small></span></a>' for u, l, t, s in [("/how-to/use-telos-in-claude/", "Claude", "Use Telos in Claude", f"{len(S.AI_APPS)} apps, one connector"), ("/how-to/use-telos-in-chatgpt/", "OpenAI", "Use Telos in ChatGPT", f"{len(S.AI_APPS)} apps, one connector"), ("/how-to/what-is-an-mcp-server/", "Notion", "What is an MCP server?", "The idea in plain words")]).replace(logo("Notion", 34), '<img class="face" src="/img/telos.webp" alt="" width="34" height="34" loading="lazy">')
    links = "".join(f'<a href="#{S.slug_of(t)}">{esc(t)}</a>' for t in topics)
    h, crumb = S.head(f"{total} How-to Guides for Working With AI | Morning Telos", f"{total} short guides for getting work done with AI in the apps you use, from Gmail and HubSpot to Claude and ChatGPT. Copy the message and try it.", "/how-to/", HOME, ())
    return h + f'''<main id="top" class="so">
  <section class="so-top"><div class="wrap">{crumb}<h1>How-to guides for <span class="clay">the apps you use.</span></h1><p class="lead">{total} short guides. Each one has a message to copy, what to check and how to make it repeat.</p>
    <div class="dir-f"><input id="find" type="search" placeholder="Search, like invoices or HubSpot" aria-label="Search the guides"></div><nav class="hw-jump" aria-label="Topics">{links}</nav></div></section>
  <section class="sec"><div class="wrap"><h2 class="big mid">Work from Claude or ChatGPT</h2><div class="tiles">{ai}</div></div></section>
  <p id="none" class="hw-none" role="status" hidden>No guide has those words yet. Try one word, like email.</p>
{parts}{B.final("Pick one guide, paste its message and see what comes back.")}{S.SCRIPTS}''' + B.FOOTER.replace("</body>", FIND + "</body>")


def built():
    out = {p["slug"]: recipe(p) for p in HOWTOS}
    out |= {f"connect-{S.slug_of(a)}-to-{w.lower()}": connect(a, w) for a in S.AI_APPS for w in AI}
    out |= {"use-telos-in-claude": assistant("Claude"), "use-telos-in-chatgpt": assistant("ChatGPT"), "what-is-an-mcp-server": what_is_mcp()}
    return {"": index(len(out)), **out}


if __name__ == "__main__":
    out = built()
    for slug, text in out.items():
        main = text[text.index("<main"):text.index("</main>")]
        assert "\u2014" not in main and not re.search(r"\{(a|b|c|app)\}", main), f"{slug}: a long dash or a word that wasn't filled in"
        f = B.ROOT / "how-to" / slug / "index.html"
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_text(text)
    sitemap([f"{U.SITE}/how-to/{s}/" if s else f"{U.SITE}/how-to/" for s in out])
    print("wrote", len(out), "pages")
