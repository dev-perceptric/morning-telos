"""The pages about two apps working together (site/integrations/<app>/<app>/). build_solutions.py writes them with the
integration pages. The words are in scripts/pages/pairs.txt, and what Telos can do with each app is in
scripts/pages/pair_slugs.json (scripts/fetch_pair_slugs.mjs)."""
import html
import json
import pathlib
import urllib.parse

import build_solutions as S
import steps as T
from pages.pairs import APPS, PAIRS

esc = S.esc
KNOWN = json.loads(pathlib.Path(__file__).with_name("pages").joinpath("pair_slugs.json").read_text())
TIMES = [("Every weekday at 8am", "Every weekday at 8am"), ("Every Monday at 9am", "Every Monday at 9am"), ("Every Friday at 4pm", "Every Friday at 4pm")]
KINDS = {"auto": ("When it happens", "ok"), "time": ("On a schedule", "warm"), "chat": ("Ask once", "")}
SEARCH = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/></svg>'
SWAP = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7h12M15 3l4 4-4 4M17 17H5M9 13l-4 4 4 4"/></svg>'


def address(pair):
    return "/".join(["integrations", *map(S.slug_of, pair["apps"])])


def check():
    """Stops the build when a page promises something Telos can't do with an app."""
    for name, a in APPS.items():
        assert S.NAMED[name]["chat"] and not S.NAMED[name].get("beta"), f"{name} can't run in automations"
        for field, kind in (("when", "triggers"), ("do", "actions")):
            for label, _, slug in a[field]:
                assert slug in KNOWN[name][kind], f"{name}: {label} uses {slug}, which isn't one of its {kind}"
    assert len({frozenset(p["apps"]) for p in PAIRS}) == len(PAIRS), "two pages are about the same apps"
    for p in PAIRS:
        page_ = " + ".join(p["apps"])
        assert {"auto", "time", "chat"} <= {j[0] for j in p["jobs"]} and len(p["jobs"]) >= 3, f"{page_} needs a job of each kind"
        assert p["ask"][0] in S.FACES and len(p["rows"]) == 3 and len(p["change"][1]) == 3, f"{page_}: the sample isn't complete"
        for kind, title, message, steps in p["jobs"]:
            for i, (app, _, slug) in enumerate(steps):
                want = "triggers" if kind == "auto" and i == 0 else "actions"
                assert slug in KNOWN[app][want], f"{page_}, {title}: {slug} can't be used, because it isn't one of {app}'s {want}"
            assert {a for a, *_ in steps} == set(p["apps"]), f"{page_}, {title} should use both apps"
            assert len(message) <= 500, f"{title}: the app cuts messages at 500 characters"


def link(pair, message):
    """Opens Telos with the message typed in, after sign-up too. Nothing is sent until the person presses Send."""
    return html.escape(S.ASK.format(urllib.parse.quote(message)).replace("#signup", f"&from={'-'.join(map(S.slug_of, pair['apps']))}-integration#signup"))


def tile(p):
    return f'<a class="so-tile" href="/{address(p)}/"><span class="pr-two">{S.logo(p["apps"][0], 30)}{S.logo(p["apps"][1], 30)}</span><span><b>{esc(" + ".join(p["apps"]))}</b><small>{esc(p["jobs"][0][1])}</small></span></a>'


def links(name):
    """The tiles on an app's own page that lead to its pair pages: nine, and the rest behind a button."""
    mine = [p for p in PAIRS if name in p["apps"]]
    if not mine:
        return ""
    rest = f'<details class="pr-rest"><summary>Show {len(mine) - 9} more</summary><div class="tiles">{"".join(map(tile, mine[9:]))}</div></details>' if len(mine) > 9 else ""
    return f'''  <section class="sec"><div class="wrap"><h2 class="big mid">{esc(name)} with your other apps</h2><div class="tiles">{"".join(map(tile, mine[:9]))}</div>{rest}</div></section>
'''


def near(pair, n=4):
    """Other pages about one of these two apps, starting after this one so every page gets linked."""
    i = PAIRS.index(pair)
    ring = [p for p in PAIRS[i + 1:] + PAIRS[:i] if set(p["apps"]) & set(pair["apps"])]
    first = [p for p in ring if pair["apps"][0] in p["apps"]][:2]
    return (first + [p for p in ring if p not in first])[:n]


def words(name):
    a = APPS[name]
    return {"logo": S.LOGO[name], "when": [[l, f"When {w}"] for l, w, _ in a["when"]] + [[l, f"{w}, check what\u2019s new in {name}"] for l, w in TIMES], "do": [[l, w] for l, w, _ in a["do"]]}


def sentence(when, do):
    return f"{when}{' and' if ', check ' in when else ','} {do}."


def picker(pair):
    """Pick what starts the job and what happens next. It works as a plain link before the script loads."""
    a, b = pair["apps"] if APPS[pair["apps"][0]]["when"] else pair["apps"][::-1]
    data = {n: words(n) for n in (a, b)}
    first = sentence(data[a]["when"][0][1], data[b]["do"][0][1])
    options = lambda items: "".join(f'<option value="{i}">{esc(x[0])}</option>' for i, x in enumerate(items))
    field = lambda id_, label, name, items: f'<label class="pk-f" for="{id_}"><small>{label}</small><span class="pk-s">{S.logo(name, 28)}<select id="{id_}">{options(items)}</select></span></label>'
    # An app Telos can only read, like Zoom, can't be the second one.
    swap = f'<button type="button" class="pk-x" aria-label="Swap the two apps">{SWAP}</button>' if data[a]["do"] else f'<span class="pk-x">{S.ARROW}</span>'
    return f'''<div class="pk" id="picker" data-from="{esc(a)}" data-to="{esc(b)}"><div class="pk-r">{field("pk-when", "When this happens", a, data[a]["when"])}{swap}{field("pk-do", "Telos does this", b, data[b]["do"])}</div>
      <p class="pk-m"><img class="face" src="/img/telos.webp" alt="" width="30" height="30"><span aria-live="polite">{esc(first)}</span><a class="btn btn-dark" href="{link(pair, first)}">Build it</a></p></div>
    <script type="application/json" id="picker-data">{json.dumps(data, ensure_ascii=False).replace("</", "<\\/")}</script>'''


def jobs(pair):
    rows = ""
    for kind, title, message, steps in pair["jobs"]:
        word, tone = KINDS[kind]
        path = "".join(f"<li>{S.logo(a, 20)}{esc(s)}</li>" for a, s, _ in steps)
        rows += f'<li><span class="pr-two">{S.logo(steps[0][0], 34)}{S.logo(steps[-1][0], 34)}</span><div><h3>{esc(title)}</h3><ol>{path}</ol></div><em class="so-tag {tone}">{word}</em><a class="btn btn-ghost" href="{link(pair, message)}" aria-label="Use this: {html.escape(title)}">Use this</a></li>'
    return rows


def actions(pair):
    """Every action of both apps, with a search."""
    tabs = lists = ""
    for i, n in enumerate(pair["apps"]):
        x = S.actions_of(n)
        rows = [(w, "Starts a job") for w, _, _ in APPS[n]["when"]] + [(w, "Changes") for w in x["write"]["names"]] + [(w, "Reads") for w in x["read"]["names"]]
        tabs += f'<button type="button" role="tab" id="tab-{i}" aria-controls="acts-{i}" aria-selected="{str(not i).lower()}">{S.logo(n, 22)}{esc(n)}</button>'
        left = sum(x[k]["n"] - len(x[k]["names"]) for k in ("read", "write"))
        lists += f'<ul role="tabpanel" id="acts-{i}" aria-labelledby="tab-{i}"{" hidden" if i else ""} data-left="{left}">{"".join(f"<li><b>{esc(w)}</b><small>{k}</small></li>" for w, k in rows)}</ul>'
    return f'''<div class="pa" id="pair-actions"><div class="pa-h"><div role="tablist" aria-label="Apps">{tabs}</div><label>{SEARCH}<input type="search" placeholder="Search actions" aria-label="Search actions"></label></div>{lists}<p class="pa-n" role="status"></p><button type="button" class="btn btn-ghost pa-more">Show all</button></div>'''


def page(pair):
    a, b = pair["apps"]
    both, path = f"{a} and {b}", f"/{address(pair)}/"
    (who, answer), rows = pair["ask"], pair["rows"]
    ask = next(j for j in pair["jobs"] if j[0] == "chat")
    auto = next(j for j in pair["jobs"] if j[0] == "auto")
    timed = next(j for j in pair["jobs"] if j[0] == "time")
    when = lambda j: j[2].split(",")[0]
    count = sum(S.actions_of(n)[k]["n"] for n in pair["apps"] for k in ("read", "write"))
    faqs = [(f"How do I connect {a} to {b}?", f"Open Integrations in Telos, connect {a}, then connect {b}. You sign in on each app\u2019s own page. Then tell Telos what should happen between them, and it builds the job for you."),
            (f"What can Telos do with {both}?", f"It can move things from one to the other when something happens, do a job on a schedule, or answer a question that needs both. Between them, you get {count} actions."),
            ("Will it change things without asking?", "When you ask in chat or set a schedule, each change waits for your approval unless you choose autopilot. An automation is different. You approve it once, when you turn it on, and then it runs by itself until you turn it off."),
            (f"Don\u2019t {both} already connect?", pair["own"]),
            ("Do I need to know how to code?", "No. You write the job the way you\u2019d explain it to a new teammate. Telos shows you each step, and you can test it before you turn it on."),
            ("What does it cost?", S.COST_APP)]
    title = f"{a} {b} Integration: Automate Both by Chat"
    title = title if len(title) <= 60 else f"{a} {b} Integration | Morning Telos"
    desc = f"Connect {a} and {b} with Telos. Pick a ready-made job or describe your own, test it once and turn it on. Free for 14 days, no card needed."
    assert len(desc) <= 165, f"{both}: the description is too long for a search result"
    h, crumb = S.head(title, desc, path, [("Home", "/"), ("Integrations", "/integrations/"), (a, f"/integrations/{S.slug_of(a)}/"), (b, path)], faqs)
    short = lambda job: [s[:2] for s in job[3]]
    first = (auto[1], when(auto), short(auto))
    steps = [
        T.step(f"Connect {a} and {b}", "You do this once, and your whole team can use both apps after that.",
               [f'Sign in to Telos, or <a href="{S.SIGN_UP}">start a free account</a>.', "Open <b>Settings</b>, then <b>Integrations</b>.", f"Press <b>Connect</b> on {esc(a)}, sign in and allow it. Then do the same for {esc(b)}."],
               T.find_app(a), "Both apps show as connected.", "If there\u2019s no Connect button, you\u2019re probably a member. Ask an owner or admin to do this step."),
        T.step("Tell Telos the job", "Say when it should start and what should happen next. Swap the parts in [brackets] for your own details.",
               ["Press <b>New chat</b>.", "Copy the message below, or write your own.", "Press <b>Send</b>."], T.write_it(who, auto[2], paste=len(auto[2]) > 90), "Telos shows you the steps it built. It\u2019s off until you turn it on.", pair["tip"], auto[2]),
        T.step("Test it once", "A test runs every step for real, so you find a wrong channel or an empty field while you\u2019re watching.",
               ["Press <b>Test it</b>, then <b>Run the test</b>.", "Wait for a result beside each step.", f"Open {esc(auto[3][-1][0])} and look at what arrived."], T.steps_run(first, "test"), "You see \u201cThe test worked. It\u2019s ready to turn on.\u201d", "If a step stops, tell Telos in the chat. It can read the error and suggest a fix."),
        T.step("Turn it on", "From here it runs without you, and you can pause it whenever you like.", ["Press <b>Turn on</b>.", "Come back after the first real run and look under <b>Last runs</b>."], T.steps_run(first, "on"), "It says On, and it stays in your Automations list."),
    ]
    need = ["A Telos account. It\u2019s free for 14 days, and you don\u2019t need a card.", f"{S.an(a).capitalize()} {esc(a)} account and {S.an(b)} {esc(b)} account.", "An owner or admin role in your Telos workspace, for the first step."]
    others = "".join(map(tile, near(pair)))
    own = "".join(f'<a class="so-tile" href="/integrations/{S.slug_of(n)}/">{S.logo(n, 34)}<span><b>{esc(n)}</b><small>{esc(S.NAMED[n]["line"])}</small></span></a>' for n in pair["apps"])
    mark = S.logo(ask[3][-1][0], 28)
    return h + f'''<main id="top" class="so">
  <section class="so-app pr"><div class="wrap">{crumb}<p class="pr-marks" aria-hidden="true"><span class="so-mark">{S.logo(a, 44)}</span><i></i><span class="so-mark">{S.logo(b, 44)}</span></p><h1>{esc(a)} + {esc(b)} <span class="clay">integration</span></h1><p class="lead">{esc(pair["lead"])}</p>
    {picker(pair)}<p class="hero-note">Free for 14 days. No card needed.</p></div></section>
  <section class="sec"><div class="wrap"><div class="pr-top"><h2 class="big">Start with a job that\u2019s ready</h2><p class="lead">Each one opens in Telos with the message typed in. Change the details, then send it.</p></div><ul class="pr-jobs">{jobs(pair)}</ul></div></section>
  <section class="sec so-tint"><div class="wrap pr-chat"><div><h2 class="big">Ask one question across both</h2><p class="lead">Telos reads {esc(ask[3][0][0])}, does the thinking, and gets the work ready in {esc(ask[3][-1][0])}. You check it before anything changes.</p></div>
    <div class="scene" role="img" aria-label="{html.escape(f"Sample chat. {who} asks: {ask[2]} Telos answers: {answer}")}">{S.chat("", who, ask[2], answer, rows, None, True)}</div></div></section>
  <section class="sec"><div class="wrap"><h2 class="big mid">You stay in charge</h2><div class="bento pr-b">
    <article class="b1"><h3>It gets the change ready. You say yes.</h3>{S.approve(a, pair["change"], mark)}</article>
    <article class="b2"><h3>It does the job again next time.</h3>{S.flow((timed[1], when(timed), short(timed)))}</article></div></div></section>
{T.block(f"How to connect {esc(a)} to {esc(b)}", steps, "It takes one message, and you don\u2019t need to code.", need)}  <section class="sec so-tint" id="actions"><div class="wrap"><div class="pr-top"><h2 class="big">{count} {esc(a)} and {esc(b)} actions</h2><p class="lead">You don\u2019t have to learn these. Describe the job, and Telos picks the right ones.</p></div>{actions(pair)}</div></section>
{S.faq(f"Questions about {esc(a)} and {esc(b)}", faqs)}
  <section class="sec"><div class="wrap"><h2 class="big mid">More ways to connect your apps</h2><div class="tiles">{others}{own}</div><p class="more mid"><a href="/integrations/">See all {len(S.ALL):,} apps</a></p></div></section>
{S.B.final(f"Connect {esc(a)} and {esc(b)}, and try one job. You&rsquo;ll see every step before it runs.")}{S.SCRIPTS}  <script src="/assets/pair.js" defer></script>
''' + S.B.FOOTER


def built():
    check()
    return {address(p): page(p) for p in PAIRS}
