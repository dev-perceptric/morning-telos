"""The steps on integration pages and how-to guides: what to press, what you'll see, what to do if it goes wrong, and an
animated screen for each one. The screens use the app's own button names (web/src/components/Integrations.tsx,
Automations.tsx, AutomationPanel.tsx, Approvals.tsx and ConnectApp.tsx), so change them together."""
import html
import re

import build_solutions as S

esc, logo = S.esc, S.logo
LENS = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4 4"/></svg>'
UP = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6"/></svg>'
TELOS = '<img class="face" src="/img/telos.webp" alt="" width="26" height="26" loading="lazy">'
# What the app's own sign-in page asks, where it's worth knowing before you get there.
ASKS = {
    "HubSpot": "If you belong to more than one HubSpot account, pick the right one from the list first.",
    "Slack": "Check the workspace name in the top corner. It\u2019s easy to pick an old one.",
    "Notion": "Notion lets you choose which pages to share. Telos only sees the ones you tick.",
    "Airtable": "Airtable lets you choose which bases to share. Telos only sees the ones you add.",
    "QuickBooks": "If you keep books for more than one company, pick the right one from the list.",
    "Jira": "If you have more than one Atlassian site, pick the one your team works in.",
    "Confluence": "If you have more than one Atlassian site, pick the one your team works in.",
    "Linear": "Check that the right Linear workspace is selected before you allow it.",
    "Salesforce": "If your company uses its own Salesforce sign-in address, choose the custom domain link on that page.",
}


def person(who, size=34):
    return f'<img class="face" src="/img/av{S.FACES[who]}.webp" alt="" width="{size}" height="{size}" loading="lazy">'


# ─────────────── the screens ───────────────

def scene(label, body, cursor=True):
    return f'<div class="scene" role="img" aria-label="{html.escape("Sample screen: " + label)}">{body}{S.CURSOR if cursor else ""}</div>'


def win(mark, title, body, side=""):
    return f'<div class="win"><p class="win-h">{mark}<b>{esc(title)}</b>{side}</p>{body}</div>'


def button(word, at, done, tail=""):
    """A button the cursor presses, and what takes its place."""
    return f'<div class="acts swap"><div><button class="btn btn-dark" type="button" tabindex="-1" data-press="{at}">{esc(word)}</button>{tail}</div><span class="sent">{S.TICK}{esc(done)}</span></div>'


def find_app(app, page="Integrations"):
    typed = 700 + len(app) * 26
    others = [a["name"] for a in S.near(app, 2)]
    li = "".join(f'<li>{logo(n, 26)}<b>{esc(n)}</b><span class="btn btn-ghost">Connect</span></li>' for n in others)
    return scene(f"searching for {app} and pressing Connect", win(TELOS, page, f'''<p class="w-in">{LENS}<span data-type="400">{esc(app)}</span></p>
      <div class="w-app" data-at="{typed}">{logo(app, 36)}<span><b>{esc(app)}</b><small>{esc(S.NAMED[app]["group"])}</small></span>{button("Connect", typed + 700, "Connected")}</div><ul class="w-li">{li}</ul>'''))


def allow(app, reads, writes):
    can = [f"Read your {app} account"] + (["Make the changes you approve"] if writes or not reads else []) + ["Stay connected until you disconnect it"]
    li = "".join(f'<li data-at="{500 + i * 350}">{S.TICK}{esc(c)}</li>' for i, c in enumerate(can))
    return scene(f"allowing Telos to use {app}", f'<div class="win w-allow"><p class="w-pair">{logo(app, 40)}<i class="hw-link"></i><img class="face" src="/img/telos.webp" alt="" width="40" height="40" loading="lazy"></p><b class="w-t">Let Telos work with {esc(app)}?</b><ul class="w-ok">{li}</ul>{button("Allow", 2000, "Connected")}</div>')


def write_it(who, words, title="New chat", mark=TELOS, go="Send", done="Sent", chip="", paste=False):
    """Someone writing a message. Long ones are pasted, as you'd do with the message on the page."""
    text = f'<p class="w-msg" data-at="700"><mark>{esc(words)}</mark></p>' if paste else f'<p class="w-msg">{chip}<span data-type="500">{esc(words)}</span></p>'
    at = 2000 if paste else 1100 + len(words) * 26
    return scene(f"{who} writes: {words}", win(mark, title, f'<div class="w-box"><p class="w-who">{person(who, 28)}<b>{who}</b></p>{text}{button(go, at, done)}</div>'))


def check_it(app, who, rows, new=False):
    """Telos's answer on the left, compared with the app one row at a time."""
    li = "".join(f'<li data-find="{900 + i * 900}">{logo(a or app, 24)}<span><b>{esc(t)}</b><small>{esc(n)}</small></span><i class="w-tick" data-at="{1300 + i * 900}">{S.TICK}</i></li>' for i, (a, t, n, _) in enumerate(rows))
    return scene(f"{who} checks each row of the answer", win(TELOS, "Telos\u2019s answer", f'<ul class="w-li w-check">{li}</ul><p class="w-say" data-at="{1500 + len(rows) * 900}">{person(who, 28)}<span>{"That\u2019s all correct." if new else f"Matches what I see in {esc(app)}."}</span></p>', logo(app, 22)), False)


def approve_it(app, who, title, lines, word="Approve"):
    dl = "".join(f'<div data-at="{300 + i * 300}"><dt>{esc(k)}</dt><dd>{esc(v)}</dd></div>' for i, (k, v) in enumerate(lines))
    return scene(f"{who} approves: {title}", f'<div class="win"><p class="win-h">{TELOS}<b>Telos prepared this</b><em class="so-tag warm">Needs your approval</em></p><p class="w-t">{logo(app, 26)}{esc(title)}</p><dl class="w-dl">{dl}</dl><div class="w-by">{person(who, 30)}{button(word, 1900, "Done", "<span class=\'btn btn-ghost\'>Edit</span>")}</div></div>')


def when_of(repeat):
    """The days and the time in "every weekday at 8am", or None when it isn't weekly."""
    m = re.fullmatch(r"every (weekday|Monday|Tuesday|Wednesday|Thursday|Friday) at ([\d:]+)([ap]m)", repeat)
    if not m:
        return None
    return ("Mon Tue Wed Thu Fri".split() if m[1] == "weekday" else [m[1][:3]]), f"{m[2] if ':' in m[2] else m[2] + ':00'} {m[3].upper()}"


def repeat_it(app, name, repeat):
    w = when_of(repeat)
    days = "".join(f'<span{" class=on" if d in w[0] else ""}>{d}</span>' for d in "Mon Tue Wed Thu Fri Sat Sun".split()) if w else ""
    plan = f'<p class="w-l">Days</p><p class="w-days" data-at="500">{days}</p><p class="w-l">Time</p><p class="w-in" data-at="900">{w[1]}</p>' if w else f'<p class="w-l">When</p><p class="w-in" data-at="500">{esc(repeat[0].upper() + repeat[1:])}</p>'
    return scene(f"turning on {name}, {repeat}", win(logo(app, 26), name, f'{plan}{button("Turn on", 1900, "On. Telos takes it from here")}'))


def steps_run(d, mode):
    """An automation's steps: being read, tested or turned on."""
    name, when, steps = d
    li = "".join(f'<li data-at="{300 + i * 450}">{logo(a, 26)}<span><small>{"When this happens" if i == 0 and when.startswith("When") else "Then" if i else "First"}</small><b>{esc(s)}</b></span>{f"<i class=w-tick>{S.TICK}</i>" if mode == "test" else ""}</li>' for i, (a, s) in enumerate(steps))
    end = {"read": f'<p class="w-say" data-at="2000">{TELOS}<span>Want something different? Tell me, and I\u2019ll change it.</span></p>', "test": button("Test it", 1900, "The test worked"), "on": button("Turn on", 1900, "On")}[mode]
    return scene(f"{name}: " + {"read": "reading each step", "test": "testing every step once", "on": "turning it on"}[mode], win(S.CLOCK, name, f'<ol class="w-run {mode}">{li}</ol>{end}'), mode != "read")


def key_form(app, fields):
    rows = "".join(f'<p class="w-l">{esc(f)}</p><p class="w-in" data-at="{500 + i * 500}">{"\u2022" * 14 if re.search("key|token|secret|password", f, re.I) else "Yours"}</p>' for i, f in enumerate(fields[:3]))
    return scene(f"pasting the {app} key and pressing Connect", win(logo(app, 26), app, f'{rows}{button("Connect", 900 + min(len(fields), 3) * 500, "Connected")}'))


def add_to_ai(who, mark, address):
    title, word, done = ("Add custom connector", "Add", "Telos added") if who == "Claude" else ("Add custom MCP server", "Create as a plugin", "Plugin created")
    tick = "" if who == "Claude" else f'<p class="w-risk" data-at="2300">{S.TICK}<span>I understand the risk</span></p>'
    return scene(f"adding Telos to {who} with its address", win(mark, title, f'<p class="w-l">Name</p><p class="w-in"><span data-type="300">Telos</span></p><p class="w-l">Address</p><p class="w-in"><span data-type="700">{address}</span></p>{tick}{button(word, 2900, done)}'))


def let_in(who, mark, name):
    li = "".join(f'<li data-at="{700 + i * 350}">{S.TICK}{c}</li>' for i, c in enumerate(["See your leads, meeting notes and routines", "Message Telos for you", "Run your routines"]))
    return scene(f"letting {who} use Telos", f'<div class="win w-allow"><p class="w-pair">{mark}<i class="hw-link"></i><img class="face" src="/img/telos.webp" alt="" width="40" height="40" loading="lazy"></p><b class="w-t">Connect {who} to Morning Telos</b><p class="w-in w-sel" data-at="300">{esc(name)}</p><ul class="w-ok">{li}</ul>{button("Allow", 2300, "Connected")}</div>')


def reply(who, words, rows, title="Telos", mark=TELOS):
    """Telos's answer, one row after the other."""
    li = "".join(f'<li data-at="{900 + i * 450}">{logo(a, 24)}<span><b>{esc(t)}</b><small>{esc(n)}</small></span><em class="so-tag">{esc(g)}</em></li>' for i, (a, t, n, g) in enumerate(rows))
    return scene(f"Telos answers {who}: {words}", win(mark, title, f'<p class="w-say" data-at="300">{TELOS}<span>{esc(words)}</span></p><ul class="w-li">{li}</ul>'), False)


# ─────────────── where an app keeps its key ───────────────

def plain(t):
    """One line of an app's sign-in help as a sentence for the page."""
    t = re.sub(r"\(e\.g\.,? ?[\"'\u201c]?\**Activepieces\**[\"'\u201d]?\)", "(like Telos)", t, flags=re.I)
    t = re.sub(r"\**Activepieces\**", "Telos", t)
    t = re.sub(r"\s*\u2014\s*|\s+--\s+", ", ", t).replace("***", "").replace("->", "\u2192")
    t = re.sub(r"\b(copy|enter|paste) (it|them) (here|below)", r"\1 \2 into Telos", t, flags=re.I)
    t = re.sub(r"(paste (?:it|them|the [\w ]+?|your [\w ]+?)) (?:into the \w+ (?:field|input) )?(?:here|below|to the input below|into the fields? below)\b", r"\1 into Telos", t, flags=re.I)
    for a, b in ((r"\bLogin to\b", "Log in to"), (r"\bNavigate to\b", "Go to"), (r"\bnavigate to\b", "go to"), (r"\bnavigating to\b", "going to"), (r"\bobtain\b", "get"), (r"\bObtain\b", "Get"), (r"\.(?=[A-Z][a-z]+ the )", ". ")):
        t = re.sub(a, b, t)
    t = html.escape(t.strip(), quote=False)
    t = re.sub(r"\[([^\]]+)\]\((https://[^)\s]+)\)", lambda m: f'<a href="{m[2].split("?utm")[0]}" rel="nofollow noopener">{m[1]}</a>', t)
    t = re.sub(r"\*\*([^*]+)\*\*", r"<b>\1</b>", t)
    t = re.sub(r"[`*]", "", t)
    t = t if t.startswith("http") else t[:1].upper() + t[1:]
    return t if t.endswith((".", ")", "!")) else t.rstrip(":;,") + "."


def tidy(t):
    """A key's one-line help as an instruction, or nothing when it doesn't say where to look."""
    parts = re.split(r"(?<=[.!)]) (?=[A-Z])", t.strip())
    while len(parts) > 1 and not re.match(VERB + r"|You can|In [A-Z]", parts[0]):
        parts.pop(0)
    t = " ".join(parts)
    t = re.sub(r"^You can (find|obtain|create|generate|get)( an?)? (it|this|them|these)\b", r"\1 your key", t)
    t = re.sub(r"^You can (find|obtain|create|generate|get)( an?)?( your)? (API (key|token)s?|key|token)\b", r"\1 your \4", t)
    t = re.sub(r"^(Find|Get) (it|this|them|these)\b", r"\1 your key", t)
    t = re.sub(r"^(Create|Generate|Get) (one|it)\b", r"\1 a key", t).replace("by go to", "by going to").replace("copy the key here", "copy the key").replace("Go My", "Go to the My")
    t = t[:1].upper() + t[1:]
    return t if len(t) > 32 and "your-host" not in t and re.match(VERB + r"|In [A-Z]", t) and not re.search(r"Regions?:|these instructions|same credentials|appropriate", t) else ""


VERB = r"(?:Go|Open|Find|Copy|Create|Get|Generate|Obtain|Navigate|Click|Log ?in|Sign in)\b"


def key_steps(app):
    """The app's own words on where to find the key, as steps. Empty when its help doesn't say."""
    help_ = S.actions_of(app)["auth"].get("help", "")
    got, want = [], 1
    for line in help_.split("\n"):
        m = re.match(r"\s*(\d+)[.)]\s+(.+)", line)
        if m and int(m[1]) == want:
            got.append(m[2])
            want += 1
        elif m and want > 1:
            break
    if len(got) < 2:
        one = next((x.strip() for x in help_.split("\n") if re.search(r"setting|dashboard|profile|\bmenu\b|create an? |https://", x, re.I) and 25 < len(x.strip()) < 260), "")
        one = tidy(one)
        got = [f"Sign in to {app}.", one] if one and not re.search(r"piece|header|e\.g\.|example|leave ", one, re.I) else []
    got = [plain(x) for x in got[:9]]
    bad = [x for x in got if len(re.sub("<[^>]+>", "", x)) > 330 or re.search(r"localhost|&lt;|\bpiece\b|redirect|callback|\]\(|\bhere\b.*https", x, re.I)]
    return [] if bad else got


# ─────────────── the steps ───────────────

def step(title, why, do, art, see="", fix="", copy=""):
    """do is a list of things to press or type, in order. see and fix are what should happen, and what to try if not."""
    return dict(title=title, why=why, do=do, art=art, see=see, fix=fix, copy=copy)


def start(app, reads, writes):
    """Finding the app and signing in: the first two steps for every app that works in chat."""
    social = app not in S.AI_APPS and not S.NAMED[app].get("beta")
    where = "Social accounts" if social else "Integrations"
    path = "Open <b>Settings</b>, then <b>Social accounts</b>." if social else "In Telos, open <b>Settings</b>, then <b>Integrations</b>."
    ask = ASKS.get(app) or ("Google lists what Telos would like to use. Tick the boxes you\u2019re happy with, because a job can only use what you allow." if app.startswith("Google") or app == "Gmail" else
                            "At some companies, a Microsoft admin has to approve new apps first. If you see that note, send it to them." if app.startswith("Microsoft") or app in S.MICROSOFT else "")
    return [
        step(f"Find {app} in Telos", f"This is where you choose which apps Telos can use. An owner or admin of your workspace does it once, and the whole team can use it after that.",
             [f'Sign in to Telos, or <a href="{S.SIGN_UP}">start a free account</a>. You only need an email address.', path, f"Press <b>Connect social accounts</b> and pick <b>{esc(app)}</b>." if social else f"Type <b>{esc(app)}</b> in the search box, then press <b>Connect</b> on its card."],
             find_app(app, where), f"{app}\u2019s own sign-in page opens.", "If there\u2019s no Connect button, you\u2019re probably a member. Ask an owner or admin to connect it for you."),
        step(f"Sign in to {app}", f"You type your password on {esc(app)}\u2019s page, so Telos never sees it.",
             [f"Sign in with the {esc(app)} account your team really uses. A personal one is easy to pick by mistake.", *([ask] if ask else []), "Read what Telos is asking for, then allow it."],
             allow(app, reads, writes), f"You\u2019re back in Telos, and {app} shows as connected.", f"If the page closes early or shows an error, press Connect again. Being signed out of {app} in your browser is the usual reason."),
    ]


def ask_step(title, who, words, why, see, fix="", brackets=False):
    do = ["Press <b>New chat</b>.", "Copy the message below and paste it in." + (" Swap the parts in [brackets] for your own details." if brackets else ""), "Send it, and give Telos a moment to read what it needs."]
    return step(title, why, do, write_it(who, words, paste=len(words) > 90), see, fix, words)


def approve_step(app, who, title, lines, see="", word="Approve"):
    return step("Approve the change", f"Telos prepares the work and stops there. Nothing changes in {esc(app)} until someone says yes.",
                ["Read the details on the card, starting with names, numbers and dates.", "Press <b>Edit</b> if something\u2019s off, and fix it right there.", f"Press <b>Approve</b> when it looks right, or <b>Deny</b> to drop it."],
                approve_it(app, who, title, lines, word), see or f"The card says it\u2019s done. Open {app}, and you\u2019ll find the change there.", "If you don\u2019t see the buttons, your role can\u2019t approve. An editor, admin or the owner can do it for you.")


def repeat_step(app, name, repeat):
    if repeat.startswith("when "):
        return step("Let it run by itself", "Some jobs shouldn\u2019t wait for a set day. Telos can start this one the moment something happens.",
                    [f"In a chat, type <b>do this {esc(repeat)}</b>.", "Read the steps on the screen that opens, and press <b>Test it</b>.", "Press <b>Turn on</b>."],
                    repeat_it(app, name, repeat), "It shows up under Automations as On, with its last runs listed inside.", "Want it to start on something else? Tell Telos in the chat, and it changes the automation for you.")
    return step("Make it repeat", "Once an answer is good, you don\u2019t need to ask again. Telos can run the same job on a schedule.",
                [f"In the same chat, type <b>do this {esc(repeat)}</b>.", "Check the name, the days and the time on the screen that opens.", "Press <b>Turn on</b>."],
                repeat_it(app, name, repeat), "It shows up under Automations as On, and each run is saved as its own chat.", "Want a different day? Tell Telos in the chat, and it changes the schedule for you.")


def automate(app, who, words, first, fields):
    """An app that works in automations: from one message to a running automation."""
    auth = S.actions_of(app).get("auth") or {"by": "none"}
    if auth["by"] == "key":
        keys = key_steps(app)
        connect = step(f"Connect {app} with a key", f"{esc(app)} uses a key in place of a password. Think of it as a spare key you cut for Telos, one you can take back in {esc(app)} whenever you like.",
                       [*(keys or [f"Sign in to {esc(app)} and open its settings.", "Look for a page called API, Developers or Integrations.", "Create a key and copy it straight away. Many apps only show it once."]),
                        *([] if any("into Telos" in k for k in keys) else [f"Paste it into Telos, then press <b>Connect</b>."])],
                       key_form(app, auth["fields"]), f"{app} appears in your list of app logins.", "If Telos says the key doesn\u2019t work, copy it again. A missing last letter or an extra space is the usual reason. Some apps also keep keys for paid plans.")
    elif auth["by"] == "page":
        connect = step(f"Sign in to {app}", f"You sign in on {esc(app)}\u2019s own page, so your password never comes to Telos.",
                       [f"When Telos asks for {esc(app)}, press <b>Sign in with {esc(app)}</b>.", "Use the account your team works in.", "Read what Telos is asking for, then allow it."],
                       allow(app, [], []), f"You\u2019re back in Telos, and {app} is ready to use.", "If you\u2019re not an owner or admin, ask one of them to do this step.")
    else:
        connect = step(f"Add {app}", f"{esc(app)} needs no password or key, so this one is quick.", [f"When Telos asks for {esc(app)}, press <b>Connect</b>.", "Connect the other apps in your message the same way."], find_app(app, "App logins"), f"{app} is ready to use.")
    return [
        step("Tell Telos the job", "Say when it should start and what should happen next. You can write it the way you\u2019d explain it to a new teammate.",
             ["Open <b>Automations</b> in Telos.", "Copy the message below, or write your own.", "Press <b>Build it</b>."], write_it(who, words, "Automations", go="Build it", done="Building"),
             "A chat opens, and Telos starts building. It asks if anything is unclear.", "Not sure what to ask for? Type \u201cwhat can I automate with " + app + "?\u201d and pick an idea.", words),
        connect,
        step("Read each step", "Telos shows you the whole automation before it runs. It reads like a short list, from top to bottom.",
             ["Look at the first line. That\u2019s what starts it.", "Read the lines under it, in order.", "Type any change in the chat, like \u201csend it to our sales channel\u201d."], steps_run(first, "read"),
             "The screen beside the chat updates as Telos makes the change."),
        step("Test it once", "A test runs every step for real, so you find a wrong channel or an empty field now, while you\u2019re watching.",
             ["Press <b>Test it</b>, then <b>Run the test</b>.", "Wait for a result beside each step.", f"Open {esc(first[2][-1][0])} and look at what arrived."], steps_run(first, "test"),
             "You see \u201cThe test worked. It\u2019s ready to turn on.\u201d", "If a step stops, tell Telos in the chat. It can read the error and suggest a fix."),
        step("Turn it on", "From here, it runs without you. You can pause it whenever you like.",
             ["Press <b>Turn on</b>.", "Come back after the first real run and look under <b>Last runs</b>.", "Press <b>Turn off</b> if you need a break from it."], steps_run(first, "on"),
             "It says On, and it stays in your Automations list."),
    ]


def ready(items):
    return '<div class="hw-ready"><h3>Before you start</h3><ul>' + "".join(f"<li>{S.TICK}<span>{i}</span></li>" for i in items) + "</ul></div>"


def block(title, steps, lead="", need=()):
    li = ""
    for x in steps:
        copy = f'<div class="hw-copy"><code>{esc(x["copy"])}</code><button type="button" class="btn btn-ghost" data-copy>Copy</button></div>' if x["copy"] else ""
        do = f'<ol class="hw-do">{"".join(f"<li>{d}</li>" for d in x["do"])}</ol>' if x["do"] else ""
        more = (f'<p class="hw-see"><b>What you\u2019ll see</b>{esc(x["see"])}</p>' if x["see"] else "") + (f'<p class="hw-fix"><b>If you get stuck</b>{esc(x["fix"])}</p>' if x["fix"] else "")
        li += f'<li><div class="hw-t"><h3>{esc(x["title"])}</h3><p>{x["why"]}</p>{do}{copy}{more}</div><div class="hw-art">{x["art"]}</div></li>'
    return f'''  <section class="sec" id="steps"><div class="wrap"><div class="hw"><h2 class="big">{title}</h2>{f"<p class='lead'>{lead}</p>" if lead else ""}</div>{ready(need) if need else ""}<ol class="hw-steps">{li}</ol><p class="hw-note">The screens are samples with made-up names, so yours may look a little different.</p></div></section>
'''
