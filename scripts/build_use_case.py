#!/usr/bin/env python3
"""Builds the use case pages at site/use-cases/<slug>/: one job the AI team does, with a sample result people can try.
Every page is one entry in PAGES. Uses the shared parts in build_service.py. Usage: python3 scripts/build_use_case.py"""
import html
import json
import pathlib
import re
import sys
import urllib.parse

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import build_service as B  # noqa: E402

APP = "https://chat.morningtelos.com/"
# The app types in at most this much of a link's message (ASK_MAX in web/src/lib/emailLinks.ts).
ASK_MAX = 500
# Words to fill in, like [3 days]. Rejects "[]" and "[a [b]]".
# https://regex101.com/?flavor=python&regex=%5C%5B%28%5B%5E%5C%5B%5C%5D%5D%2B%29%5C%5D&testString=after%20%5B3%20days%5D
FILL = re.compile(r"\[([^\[\]]+)\]")
esc = html.escape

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
  .uc-say img { width: 34px; height: 34px; border-radius: 50%; object-fit: cover; background: var(--ivory-3); }
  .uc-say b.who { display: block; font-weight: 600; font-size: 14px; }
  .uc-rows { list-style: none; border: 1px solid var(--line); border-radius: 12px; margin-top: 10px; overflow: hidden; }
  .uc-rows li { border-top: 1px solid var(--line); }
  .uc-rows li:first-child { border-top: 0; }
  .uc-rows button { display: grid; grid-template-columns: 1fr auto; gap: 2px 12px; width: 100%; text-align: left; padding: 10px 14px; font-size: 14px; }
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
  .uc-try { display: grid; grid-template-columns: .8fr 1.2fr; gap: 56px; align-items: start; }
  .uc-prompt { background: var(--white); border: 1px solid var(--line); border-radius: 18px; padding: 24px; font-size: 18px; line-height: 2; box-shadow: 0 30px 60px -45px rgba(46,41,38,.5); }
  .uc-prompt input { font: inherit; font-weight: 500; line-height: 1.4; color: var(--orange-ink); background: var(--clay-bg); border: 0; border-bottom: 2px solid var(--clay); border-radius: 6px 6px 0 0; padding: 1px 8px; max-width: 100%; }
  .uc-prompt input:focus { outline: 2px solid var(--clay); outline-offset: 2px; }
  .uc-prompt .row { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 20px; line-height: 1.5; }
  .uc-steps { list-style: none; display: grid; grid-template-columns: repeat(4, 1fr); gap: 16px; margin-top: 32px; }
  .uc-steps li { border-top: 2px solid var(--clay); padding-top: 16px; }
  .uc-steps b { display: block; font-weight: 600; font-size: 18px; margin-bottom: 6px; }
  .uc-steps p { color: var(--ink-3); font-size: 16px; }
  .uc-facts { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; margin-top: 28px; }
  .uc-fact { border: 1px solid var(--line); border-radius: 16px; background: var(--white); padding: 20px; }
  .uc-fact h3 { font-weight: 600; font-size: 16px; margin-bottom: 8px; }
  .uc-fact p { color: var(--ink-3); font-size: 15px; }
  .uc-apps { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 10px; }
  .uc-apps span { border: 1px solid var(--line-2); border-radius: 999px; padding: 4px 12px; font-size: 14px; font-weight: 500; }
  .uc-calc { display: grid; grid-template-columns: 1fr 1fr; gap: 40px; margin-top: 28px; align-items: center; }
  .uc-calc label { display: block; font-size: 15px; margin-bottom: 20px; }
  .uc-calc label span { display: flex; justify-content: space-between; }
  .uc-calc output { font-weight: 600; }
  .uc-calc input { width: 100%; accent-color: var(--clay); margin-top: 8px; }
  .uc-sum { border-radius: 18px; background: var(--ink); color: var(--white); padding: 32px; }
  .uc-sum b { display: block; font-weight: 500; font-size: clamp(40px, 5vw, 60px); line-height: 1.05; letter-spacing: -.02em; margin: 4px 0 10px; font-variant-numeric: tabular-nums; }
  .uc-sum p { color: rgba(255,255,255,.78); font-size: 15px; }
  .uc-more { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; margin-top: 28px; }
  .uc-more div { border: 1px solid var(--line); border-radius: 16px; padding: 22px; background: var(--white); }
  .uc-more h3 { font-weight: 600; font-size: 18px; margin-bottom: 6px; }
  .uc-more p { color: var(--ink-3); font-size: 15px; }
  @media (max-width: 1000px) { .uc-hero .wrap, .uc-try, .uc-calc { grid-template-columns: minmax(0, 1fr); gap: 32px; } .uc-steps { grid-template-columns: 1fr 1fr; } .uc-facts, .uc-more { grid-template-columns: 1fr; } }
  @media (max-width: 560px) { .uc-steps { grid-template-columns: 1fr; } .uc-sec { padding: 52px 0; } .uc-chat { padding: 16px 14px; } .uc-prompt { font-size: 17px; padding: 18px; } }
'''

JS = '''
(() => {
  const d = JSON.parse(document.getElementById("uc-data").textContent);
  const $ = (s) => document.querySelector(s), all = (s) => [...document.querySelectorAll(s)];
  const state = d.rows.map(() => "");
  let at = 0;
  const draw = () => {
    all(".uc-rows button").forEach((b, i) => b.setAttribute("aria-pressed", String(i === at)));
    $("#uc-to").textContent = "Draft to " + d.rows[at].to;
    $("#uc-text").textContent = d.rows[at].draft;
    $("#uc-ask").hidden = Boolean(state[at]);
    $("#uc-done").hidden = !state[at];
    $("#uc-done").textContent = state[at];
  };
  all(".uc-rows button").forEach((b, i) => b.addEventListener("click", () => { at = i; draw(); }));
  $("#uc-yes").addEventListener("click", () => { state[at] = "Approved. " + d.sent; draw(); });
  $("#uc-no").addEventListener("click", () => { state[at] = "Skipped. Nothing was sent."; draw(); });
  draw();

  const fills = all(".uc-prompt input");
  const text = () => all(".uc-words > *").map((e) => (e.tagName === "INPUT" ? e.value.trim() || e.defaultValue : e.textContent)).join("");
  const link = () => {
    fills.forEach((f) => { f.style.width = Math.max(4, f.value.length + 2) + "ch"; });
    all("a[data-try]").forEach((a) => { a.href = d.app + "?ask=" + encodeURIComponent(text().slice(0, d.max)) + "#signup"; });
  };
  fills.forEach((f) => f.addEventListener("input", link));
  link();
  $("#uc-copy").addEventListener("click", async (e) => {
    const b = e.currentTarget;
    try { await navigator.clipboard.writeText(text()); b.textContent = "Copied"; } catch { b.textContent = "Copy didn't work"; }
    setTimeout(() => { b.textContent = "Copy the words"; }, 1800);
  });

  const nums = all(".uc-calc input"), show = (n, unit) => (unit === "$" ? "$" + n.toLocaleString("en-US") : n.toLocaleString("en-US") + unit);
  const sum = () => {
    nums.forEach((n) => { n.parentElement.querySelector("output").textContent = show(Number(n.value), n.dataset.unit); });
    $("#uc-total").textContent = show(Math.round(nums.reduce((t, n) => t * Number(n.value) * (n.dataset.unit === "%" ? 0.01 : 1), d.times)), d.unit);
  };
  nums.forEach((n) => n.addEventListener("input", sum));
  sum();
})();
'''


def try_link(prompt):
    return f"{APP}?ask={urllib.parse.quote(FILL.sub(r'\\1', prompt))}#signup"


def page(p):
    plain = FILL.sub(r"\1", p["prompt"])
    assert len(plain) <= ASK_MAX, f"{p['slug']}: the prompt is {len(plain)} characters, over {ASK_MAX}"
    url = f"https://morningtelos.com/use-cases/{p['slug']}/"
    schema = [
        {"@context": "https://schema.org", "@type": "FAQPage", "mainEntity": [{"@type": "Question", "name": a, "acceptedAnswer": {"@type": "Answer", "text": b}} for a, b in p["faqs"]]},
        {"@context": "https://schema.org", "@type": "BreadcrumbList", "itemListElement": [{"@type": "ListItem", "position": i + 1, "name": n} for i, n in enumerate(["Use cases", p["dept"], p["name"]])]},
    ]
    head = re.sub(r"<title>.*?</title>", lambda _: f"<title>{esc(p['title'])}</title>", B.HEAD)
    head = re.sub(r'<meta name="description" content="[^"]*">', lambda _: f'<meta name="description" content="{esc(p["desc"])}">', head)
    extra = f'<link rel="canonical" href="{url}">\n' + "".join(f'<script type="application/ld+json">{json.dumps(s)}</script>\n' for s in schema) + f"<style>{CSS}</style>\n"
    head = head.replace('<link rel="stylesheet" href="/assets/site.css">', '<link rel="stylesheet" href="/assets/site.css">\n' + extra)

    who, role, face = p["who"]
    img = f'<img src="/img/team/{face}-face.webp" alt="" width="34" height="34">'
    go = lambda label, cls: f'<a class="btn {cls} btn-lg" data-try href="{esc(try_link(p["prompt"]))}">{label} <span class="arr">→</span></a>'
    rows = "".join(f'<li><button type="button" aria-pressed="{"true" if i == 0 else "false"}"><span>{esc(r["name"])}</span><em>{esc(r["value"])}</em><small>{esc(r["why"])}</small></button></li>' for i, r in enumerate(p["rows"]))
    # Odd pieces are the words to fill in.
    words = "".join(f'<input value="{esc(w)}" aria-label="{esc(w)}, change this" size="{len(w) + 1}">' if i % 2 else f"<span>{esc(w)}</span>" for i, w in enumerate(FILL.split(p["prompt"])))
    steps = "".join(f"<li><b>{esc(a)}</b><p>{esc(b)}</p></li>" for a, b in p["steps"])
    apps = "".join(f"<span>{esc(a)}</span>" for a in p["apps"])
    sliders = "".join(f'<label><span>{esc(n)} <output></output></span><input type="range" min="{lo}" max="{hi}" step="{st}" value="{v}" data-unit="{u}"></label>' for n, lo, hi, st, v, u in p["calc"]["sliders"])
    more = "".join(f"<div><h3>{esc(a)}</h3><p>{esc(b)}</p></div>" for a, b in p["more"])
    data = json.dumps({"rows": p["rows"], "sent": p["sent"], "app": APP, "max": ASK_MAX, "times": p["calc"]["times"], "unit": p["calc"]["unit"]}).replace("<", "\\u003c")

    body = f'''<main id="top">
  <section class="uc-hero">
    <div class="wrap">
      <div>
        <div class="crumb"><a href="/">Home</a> / Use cases / {esc(p["dept"])}</div>
        <h1>{esc(p["h1"][0])} <span class="clay">{esc(p["h1"][1])}</span></h1>
        <p class="lead">{esc(p["lead"])}</p>
        <div class="hero-ctas">{go("Try it free", "btn-dark")}<a class="btn btn-ghost btn-lg" href="#try">Make it yours</a></div>
        <p class="uc-small">Free for 14 days. No card needed.</p>
        <div class="uc-by">{img}<span><b>{who}</b>, your {role}, does this one</span></div>
      </div>
      <div>
        <div class="uc-demo" role="group" aria-label="A sample result you can try">
          <div class="uc-bar"><span>{esc(p["when"])}</span><span>Sample</span></div>
          <div class="uc-chat">
            <div class="uc-me">{esc(p["asked"])}</div>
            <div class="uc-say">{img}<div><b class="who">{who}</b>{esc(p["answer"])}
              <ul class="uc-rows">{rows}</ul>
              <div class="uc-draft"><small id="uc-to"></small><p id="uc-text"></p>
                <div class="uc-acts" aria-live="polite"><span id="uc-ask"><button type="button" class="yes" id="uc-yes">Approve</button> <button type="button" id="uc-no">Skip</button></span><span class="ok" id="uc-done" hidden></span></div>
              </div></div></div>
          </div>
        </div>
        <p class="uc-note">Go ahead, press the buttons. The names and numbers are made up.</p>
      </div>
    </div>
  </section>

  <section class="uc-sec uc-tint" id="try">
    <div class="wrap uc-try">
      <div><h2 class="big">Make it yours</h2><p class="lead">{esc(p["try_lead"])}</p></div>
      <div class="uc-prompt"><div class="uc-words">{words}</div>
        <div class="row">{go(f"Ask {who} this", "btn-dark")}<button type="button" class="btn btn-ghost btn-lg" id="uc-copy">Copy the words</button></div></div>
    </div>
  </section>

  <section class="uc-sec"><div class="wrap">
    <h2 class="big">How it works</h2>
    <ol class="uc-steps">{steps}</ol>
    <div class="uc-facts">
      <div class="uc-fact"><h3>What you connect</h3><div class="uc-apps">{apps}</div><p>{esc(p["apps_note"])}</p></div>
      <div class="uc-fact"><h3>When it runs</h3><p>{esc(p["runs"])}</p></div>
      <div class="uc-fact"><h3>What needs your OK</h3><p>{esc(p["ok"])}</p></div>
    </div>
  </div></section>

  <section class="uc-sec uc-tint"><div class="wrap">
    <h2 class="big">{esc(p["calc"]["head"])}</h2>
    <p class="lead">{esc(p["calc"]["lead"])}</p>
    <div class="uc-calc"><div>{sliders}</div><div class="uc-sum" aria-live="polite">{esc(p["calc"]["label"])}<b id="uc-total"></b><p>{esc(p["calc"]["note"])}</p></div></div>
  </div></section>

  <section class="uc-sec"><div class="wrap">
    <h2 class="big">What to try next</h2>
    <div class="uc-more">{more}</div>
  </div></section>

'''
    final = re.sub(r"<p>Tell us where your business.*?</p>", lambda _: f"<p>{esc(p['final'])}</p>", B.FINAL)
    tail = f'<script type="application/json" id="uc-data">{data}</script>\n<script>{JS}</script>\n'
    return head + body + B.faq_block(esc(p["faq_title"]), [(esc(a), esc(b)) for a, b in p["faqs"]]) + final + B.FOOTER.replace("</body>", tail + "</body>")


PAGES = [
    {
        "slug": "follow-up-on-quiet-quotes",
        "dept": "Sales",
        "name": "Follow up on quiet quotes",
        "title": "Follow Up on Quiet Quotes Automatically | Morning Telos",
        "desc": "Midas finds the quotes nobody answered, drafts a friendly follow-up for each one, and waits for your OK. Try the sample, then use it free for 14 days.",
        "h1": ("Follow up on every quote", "that went quiet."),
        "lead": "You sent the price, and then nothing. Midas checks for quiet quotes each morning and drafts a kind nudge for each one, so good jobs don't slip away while you're busy.",
        "who": ("Midas", "AI sales rep", "midas"),
        "when": "Tuesday, 8:00 AM",
        "asked": "Which quotes went quiet?",
        "answer": "Three quotes have had no answer for 3 days or more. I drafted a note for each one.",
        "rows": [
            {"name": "Maria Ortiz, kitchen remodel", "value": "$8,400", "why": "Sent 5 days ago, asked about finish dates", "to": "Maria", "draft": "Hi Maria,\n\nI wanted to check in on the kitchen quote. You asked about finishing before your family visits in March, and we can still make that work if we start by February 9.\n\nWould a quick call on Thursday help?"},
            {"name": "Glen Park Dental, new lighting", "value": "$3,150", "why": "Sent 4 days ago, no reply yet", "to": "Glen Park Dental", "draft": "Hi Dr. Shah,\n\nJust making sure the lighting quote reached you. We can do the work on a Saturday, so you won't need to close.\n\nDo you have any questions I can answer?"},
            {"name": "Tom Becker, deck repair", "value": "$1,900", "why": "Sent 9 days ago, asked about price", "to": "Tom", "draft": "Hi Tom,\n\nYou mentioned the deck quote was a little over budget. If we keep the current railings, it comes down to $1,450 and the rest of the work stays the same.\n\nWant me to send that version?"},
        ],
        "sent": "In the real app, the email goes out from your own inbox.",
        "prompt": "Every weekday at [8 AM], find quotes in [Pipedrive] with no reply after [3 days]. Draft a short, friendly follow-up for each one from my Gmail. Mention what they asked about. Show me every draft first, and don't send anything until I say yes.",
        "try_lead": "Change the orange words to fit your business. Then one click takes you to Midas with your message typed in and ready to send.",
        "steps": [
            ("Finds the quiet ones", "Midas looks through your open deals for quotes with no reply after the number of days you picked."),
            ("Reads the history", "He checks your last emails with that person, so the note mentions what they really asked."),
            ("Drafts each note", "You get a short email for each quote, written the way you talk to customers."),
            ("Waits for you", "Approve, change or skip each one. Tomorrow he checks again."),
        ],
        "apps": ["Pipedrive", "Gmail"],
        "apps_note": "HubSpot, Salesforce and Outlook work too. You sign in once, and there's nothing to install.",
        "runs": "Every weekday morning at the time you pick. You can also ask any time in chat.",
        "ok": "Every email. Midas can't send a follow-up until you approve it, unless you turn on autopilot for him.",
        "calc": {
            "head": "What quiet quotes could be worth",
            "lead": "Move the sliders to match a normal month. It's a rough guess to help you decide if this is worth your time.",
            "sliders": [("Quotes that go quiet each month", 1, 40, 1, 10, ""), ("Average quote", 100, 10000, 100, 1500, "$"), ("Quiet quotes a follow-up wins back", 1, 30, 1, 10, "%")],
            "times": 1,
            "unit": "$",
            "label": "Extra work won each month",
            "note": "This is your own estimate, not a promise. The share you win back is the biggest guess, so start low.",
        },
        "more": [("Reply to new leads in minutes", "Drafts a first reply to every new inquiry, with times to talk."), ("Wake up stalled deals", "Lists deals with no activity in 14 days and drafts the next message."), ("Chase overdue invoices", "Finds late invoices and drafts a polite reminder for each one.")],
        "faq_title": "Questions about quote follow-up",
        "faqs": [
            ("Will Midas email my customers without asking me?", "No. Each follow-up waits in your approvals until you say yes. If you come to trust him with it, you can turn on autopilot, and you can turn it off again at any time."),
            ("How long should I wait before following up on a quote?", "Three working days is a good place to start for most small jobs. People often need longer for big ones, so you might pick a week if your quotes are over $10,000."),
            ("What if someone already replied?", "Midas checks your inbox before he drafts, and he leaves out people who answered. It still helps to glance at the list, because he can't see a phone call you didn't write down."),
            ("Do I need a CRM?", "It helps, but you can start without one. Tell Midas to look for quotes in your sent email instead, and he'll work from there."),
            ("What does it cost?", "You can try it free for 14 days without a card. After that, Starter is $49 a month and Pro is $149 a month."),
        ],
        "final": "Hand Midas your quiet quotes and see the first drafts today.",
    },
    {
        "slug": "chase-overdue-invoices",
        "dept": "Finance",
        "name": "Chase overdue invoices",
        "title": "Chase Overdue Invoices Automatically | Morning Telos",
        "desc": "Midas finds late invoices in QuickBooks, drafts a polite reminder for each one, and waits for your OK. Try the sample, then use it free for 14 days.",
        "h1": ("Get paid on time", "without the awkward emails."),
        "lead": "Asking for money is nobody's favorite job. Midas watches QuickBooks for late invoices and drafts a polite reminder that fits how late each one is.",
        "who": ("Midas", "AI sales rep", "midas"),
        "when": "Monday, 9:00 AM",
        "asked": "Who owes us money?",
        "answer": "Three invoices are late, $4,720 in total. I matched the tone to how late each one is.",
        "rows": [
            {"name": "Bloom Bakery, invoice 1042", "value": "$620", "why": "3 days late, usually pays on time", "to": "Bloom Bakery", "draft": "Hi Ana,\n\nA quick note that invoice 1042 for $620 was due on Friday. It may have slipped past in a busy week.\n\nYou can pay with the link on the invoice. Thank you!"},
            {"name": "Harbor Gym, invoice 1031", "value": "$1,800", "why": "16 days late, second reminder", "to": "Harbor Gym", "draft": "Hi Chris,\n\nInvoice 1031 for $1,800 is now 16 days past due. Could you tell me which day we can expect it?\n\nIf something looks wrong on the invoice, let me know and I'll fix it today."},
            {"name": "Lane & Co, invoice 1017", "value": "$2,300", "why": "41 days late, no reply twice", "to": "Lane & Co", "draft": "Hi Jordan,\n\nInvoice 1017 for $2,300 is 41 days late, and I haven't heard back from you yet.\n\nIf paying it all at once is hard, we can split it into two payments. Please reply by Friday so we can agree on a plan."},
        ],
        "sent": "In the real app, the reminder goes out from your own inbox.",
        "prompt": "Every [Monday] at [9 AM], check QuickBooks for invoices more than [3 days] late. Draft a polite reminder for each one from my Gmail, a little firmer the later it is. Offer a payment plan after [30 days]. Show me every draft first, and don't send anything until I say yes.",
        "try_lead": "Change the orange words to fit how you like to do things. Then one click takes you to Midas with your message typed in and ready to send.",
        "steps": [
            ("Checks QuickBooks", "Midas lists every unpaid invoice past its due date and how late it is."),
            ("Looks for a reason", "He checks your recent emails, in case the customer already asked a question."),
            ("Matches the tone", "A few days late gets a light reminder. A month late gets a clear date and a way to split it."),
            ("Waits for you", "Approve, change or skip each one, so a good customer never gets the wrong note."),
        ],
        "apps": ["QuickBooks", "Gmail"],
        "apps_note": "Outlook works too. You sign in once, and there's nothing to install.",
        "runs": "Once a week on the day you pick. You can also ask any time in chat.",
        "ok": "Every reminder. Midas can't email a customer until you approve it, unless you turn on autopilot for him.",
        "calc": {
            "head": "How much time you could get back",
            "lead": "Move the sliders to match a normal month. It's a rough guess to help you decide if this is worth your time.",
            "sliders": [("Late invoices each month", 1, 60, 1, 12, ""), ("Reminders for each one", 1, 5, 1, 2, ""), ("Minutes to check and write one", 2, 30, 1, 10, " min")],
            "times": 12 / 60,
            "unit": " hours",
            "label": "Time spent chasing each year",
            "note": "You'll still spend a moment reading each draft, so you won't get every minute back.",
        },
        "more": [("Weekly cash summary", "Shows money in, money out and what's still owed."), ("Remind before an invoice is due", "Sends a friendly note three days ahead."), ("Follow up on quiet quotes", "Finds quotes with no answer and drafts a friendly nudge for each one.")],
        "faq_title": "Questions about late invoices",
        "faqs": [
            ("Will this upset my customers?", "It shouldn't. The first reminder assumes they forgot, which is usually true, and you read every note before it goes. If a customer is having a hard time, skip them or call them yourself."),
            ("When should I send the first reminder?", "Around three days after the due date works well for most businesses. It leaves time for a bank transfer to arrive, and the job is still fresh in their mind."),
            ("Can Midas take the payment?", "No. He writes the reminder, and your customer pays the way they do now, such as the link on your QuickBooks invoice."),
            ("Does it work with Xero or FreshBooks?", "Not yet. Today it reads invoices from QuickBooks."),
            ("What does it cost?", "You can try it free for 14 days without a card. After that, Starter is $49 a month and Pro is $149 a month."),
        ],
        "final": "Let Midas find the late ones and see the first drafts today.",
    },
]

if __name__ == "__main__":
    for p in PAGES:
        out = B.ROOT / "use-cases" / p["slug"] / "index.html"
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(page(p))
        print("wrote", out.relative_to(B.ROOT.parent))
