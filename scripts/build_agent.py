#!/usr/bin/env python3
"""Builds one landing page per AI employee.

Usage: python3 scripts/build_agent.py
Writes site/ai-employees/<slug>/index.html for every agent in AGENTS.
Reuses build_service.build(), so the nav, logos, steps, ribbons, final
call to action and footer all come from site/index.html.
"""
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import build_service as bs  # noqa: E402
from build_service import viz_resp, viz_chat, viz_data, viz_week, VIZ_YOU, VIZ_TOOLS  # noqa: E402

ROOT = bs.ROOT
SECTION = "ai-employees"

# ---------- icons (24x24, stroked) ----------
I = dict(
    mail='<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>',
    cal='<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    clock='<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    user='<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-7 8-7s8 3 8 7"/>',
    chat='<path d="M4 5h16v10H9l-5 4z"/><path d="M9 9h6M9 12h3"/>',
    chart='<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
    up='<path d="M4 18l6-6 4 4 6-8"/><path d="M15 8h5v5"/>',
    search='<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
    warn='<path d="M12 3l9 16H3z"/><path d="M12 10v4M12 17v.5"/>',
    doc='<path d="M7 3h8l4 4v14H7z"/><path d="M15 3v4h4"/><path d="M10 12h6M10 16h4"/>',
    grid='<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
    target='<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/><circle cx="12" cy="12" r="1"/>',
    send='<path d="M3 11l18-8-8 18-2-8z"/>',
    heart='<path d="M12 20s-7-4.5-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.5-7 10-7 10z"/>',
    photo='<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-8 8"/>',
    hammer='<path d="M14 6l4 4-8 8H6v-4z"/><path d="M4 20h16"/>',
    page='<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M8 13h8M8 16h5"/>',
    money='<circle cx="12" cy="12" r="9"/><path d="M15 9h-4a2 2 0 0 0 0 4h2a2 2 0 0 1 0 4H9M12 6v2M12 16v2"/>',
    list='<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
    shield='<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M9 12l2 2 4-4"/>',
    bell='<path d="M6 16v-5a6 6 0 0 1 12 0v5l2 2H4z"/><path d="M10 21h4"/>',
    link='<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
    spark='<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5L18 18M6 18l2.5-2.5M15.5 8.5L18 6"/>',
)
BIG = dict(  # 40x40 icons for viz_data
    chart='<path d="M8 32V18M17 32V8M26 32V22M34 32H6"/>',
    crm='<rect x="7" y="9" width="26" height="22" rx="3"/><path d="M7 16h26M14 16v15"/>',
    cal='<rect x="6" y="9" width="28" height="24" rx="3"/><path d="M6 16h28M13 5v6M27 5v6"/>',
)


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


def signature(a):
    k, n = a["key"], a["name"]
    msgs, dl = "", 0.3
    for m in a["chat"]:
        if m[0] == "you":
            msgs += f'<div class="msg you" style="--dl:{dl:.2f}s"><span class="b">{m[1]}</span></div>'
        elif m[0] == "ag":
            msgs += f'<div class="msg" style="--dl:{dl:.2f}s"><img class="fav" src="/img/team/{k}-face.webp" alt=""><div><small>{n}</small><span class="b">{m[1]}</span></div></div>'
        else:
            _, title, body, btns = m
            b = ''.join(f'<span{" class=\"ok\"" if j == 0 else ""}>{x}</span>' for j, x in enumerate(btns))
            msgs += (f'<div class="msg" style="--dl:{dl:.2f}s"><img class="fav" src="/img/team/{k}-face.webp" alt=""><div><small>{n}</small>'
                     f'<div class="apcard"><div class="aphead"><b>{title}</b><span class="tag">Needs your OK</span></div>'
                     f'<div class="apbody">{body}</div><div class="apbtns">{b}</div></div></div></div>')
        dl += 0.7
    p = a["profile"]
    tools = ''.join(f'<span>{t}</span>' for t in p["tools"])
    return f'''  <section class="agsig" id="demo">
    <div class="wrap">
      <div class="head">
        <h2 class="big rv">{a["sig_head"]}</h2>
        <p class="lead rv" style="--d:.1s">{a["sig_lead"]}</p>
      </div>
      <div class="agsig-grid">
        <aside class="pcard rv">
          <div class="top"><img src="/img/team/{k}-face.webp" alt="{n}" width="64" height="64"><div><span class="role">AI {a["role_long"]}</span><h3>{n} {a["title_word"]}</h3></div></div>
          <dl>
            <div><dt>Good at</dt><dd>{p["good"]}</dd></div>
            <div><dt>Works in</dt><dd class="tools">{tools}</dd></div>
            <div><dt>Says</dt><dd class="quote">&ldquo;{p["says"]}&rdquo;</dd></div>
            <div><dt>Fun fact</dt><dd>{p["fact"]}</dd></div>
          </dl>
        </aside>
        <div class="app chat draw rv rv-s">
          <div class="app-bar"><i></i><i></i><i></i><span class="ttl">example · chat with {n}</span><span class="clock"><span class="dot-live"></span>online</span></div>
          <div class="chat-body">{msgs}</div>
        </div>
      </div>
      <p class="onote rv">Example chat. Names and numbers are made up.</p>
    </div>
  </section>

'''



def phone_section(a):
    """A phone with an example chat, beside a short pitch. Only for agents with a "phone" entry; the rest get nothing.
    Each invite is approved on its own, the same as in the app."""
    ph = a.get("phone")
    if not ph:
        return ""
    k, n = a["key"], a["name"]
    msgs, dl = "", 0.3
    for m in ph["you"]:
        msgs += f'<div class="msg you" style="--dl:{dl:.1f}s"><span class="b">{m}</span></div>'
        dl += 0.9
    msgs += f'<div class="msg" style="--dl:{dl:.1f}s"><img class="fav" src="/img/team/{k}-face.webp" alt=""><span class="b">{ph["reply"]}</span></div>'
    dl += 0.8
    for i, (title, when) in enumerate(ph["invites"]):
        msgs += (f'<div class="msg inv" style="--dl:{dl + i * .3:.1f}s;--ok:{dl + 1.6 + i * .9:.1f}s"><div class="invcard"><b>{title}</b><small>{when}</small>'
                 '<span class="invbtn"><i aria-hidden="true">Approve and send</i><i>Invite sent &#10003;</i></span></div></div>')
    text = ''.join(f'<p class="rv" style="--d:{.1 + i * .08:.2f}s">{t}</p>' for i, t in enumerate(ph["text"]))
    return f'''  <section class="ph" id="phone">
    <div class="wrap ph-grid">
      <div class="ph-copy">
        <h2 class="big rv">{ph["head"]}</h2>
        {text}
        <a class="btn btn-dark btn-lg rv" style="--d:.3s" href="https://chat.morningtelos.com/#signup">Start free trial <span class="arr">&rarr;</span></a>
      </div>
      <div class="ph-side">
        <div class="phone draw">
          <div class="ph-top"><img src="/img/team/{k}-face.webp" alt="" width="36" height="36"><div><b>{n}</b><small>AI {a["role_long"]}</small></div></div>
          <div class="ph-chat">{msgs}</div>
        </div>
        <p class="ph-note">Example chat. Names and times are made up.</p>
      </div>
    </div>
  </section>

'''


PHONE_CSS = '''
  .ph { padding: 110px 0; background: linear-gradient(to bottom, var(--ivory), var(--clay-bg) 45%, var(--ivory)); }
  .ph-grid { display: grid; grid-template-columns: 1.1fr 1fr; gap: 64px; align-items: center; }
  .ph-copy p { font-size: 19px; color: var(--ink-3); max-width: 46ch; margin-top: 20px; }
  .ph-copy .btn { margin-top: 32px; }
  .ph-side { justify-self: center; width: 100%; max-width: 360px; }
  .phone { border: 9px solid var(--ink); border-radius: 46px; background: var(--white); overflow: hidden; box-shadow: 0 50px 90px -50px rgba(46,41,38,.6); }
  .ph-top { display: flex; align-items: center; gap: 10px; padding: 18px 20px 14px; border-bottom: 1px solid var(--line); }
  .ph-top img { width: 36px; height: 36px; border-radius: 50%; object-fit: cover; }
  .ph-top b { display: block; font-size: 15px; font-weight: 600; line-height: 1.25; } .ph-top small { font-size: 12.5px; color: var(--ink-3); }
  .ph-chat { display: grid; gap: 10px; align-content: start; padding: 18px 14px 26px; min-height: 500px; }
  .phone.in .msg { opacity: 1; transform: none; }
  .phone .msg .fav { width: 26px; height: 26px; }
  .phone .msg .b { max-width: 250px; padding: 10px 13px; font-size: 14px; }
  .phone .msg.inv { padding-left: 36px; }
  .invcard { width: 100%; border: 1px solid var(--line); border-radius: 14px; padding: 12px 13px; background: var(--white); box-shadow: 0 14px 30px -22px rgba(46,41,38,.4); }
  .invcard b { display: block; font-size: 14px; font-weight: 600; }
  .phone .invcard small { font-size: 13px; font-weight: 400; color: var(--ink-3); margin: 2px 0 10px; }
  .invbtn { display: grid; border-radius: 8px; font-size: 13px; font-weight: 600; text-align: center; background: var(--orange-ink); color: #fff; transition: background .4s var(--ok), color .4s var(--ok); }
  .invbtn i { grid-area: 1 / 1; padding: 7px 12px; font-style: normal; transition: opacity .3s var(--ok); }
  .invbtn i + i { opacity: 0; }
  .phone.in .invbtn { background: var(--clay-bg); color: var(--orange-ink); }
  .phone.in .invbtn i { opacity: 0; } .phone.in .invbtn i + i { opacity: 1; }
  .ph-note { margin-top: 16px; text-align: center; font-size: 13px; color: var(--ink-3); }
  @media (max-width: 900px) { .ph { padding: 72px 0; } .ph-grid { grid-template-columns: 1fr; gap: 44px; } .ph-chat { min-height: 0; } }
'''


CSS = '''
  .hero.svc .statue { mix-blend-mode: normal; -webkit-mask-image: linear-gradient(to bottom, #000 84%, transparent 100%); mask-image: linear-gradient(to bottom, #000 84%, transparent 100%); }
  .hero .crumb b { color: var(--clay); font-weight: 500; }
  .agsig { padding: 40px 0 120px; }
  .agsig .head { display: grid; grid-template-columns: 1.2fr 1fr; gap: 48px; align-items: end; margin-bottom: 40px; }
  .agsig-grid { display: grid; grid-template-columns: 340px 1fr; gap: 24px; align-items: start; }
  .pcard { border: 1px solid var(--line); border-radius: 16px; background: var(--white); padding: 24px; }
  .pcard .top { display: flex; gap: 14px; align-items: center; margin-bottom: 20px; padding-bottom: 20px; border-bottom: 1px solid var(--line); }
  .pcard img { width: 64px; height: 64px; border-radius: 50%; object-fit: cover; border: 1px solid var(--line); flex: none; }
  .pcard h3 { font-family: var(--serif); font-weight: 500; font-size: 25px; line-height: 1.15; }
  .pcard .role { font-family: var(--sans); font-weight: 600; font-size: 10.5px; letter-spacing: .04em; text-transform: uppercase; color: var(--clay); }
  .pcard dl { display: grid; gap: 16px; }
  .pcard dt { font-family: var(--sans); font-weight: 600; font-size: 10.5px; letter-spacing: .04em; text-transform: uppercase; color: var(--ink-4); margin-bottom: 5px; }
  .pcard dd { font-size: 15px; line-height: 1.5; color: var(--ink-2); }
  .pcard .quote { font-family: var(--serif); font-weight: 500; font-size: 21px; font-style: italic; color: var(--ink); }
  .pcard .tools { display: flex; flex-wrap: wrap; gap: 6px; }
  .pcard .tools span { font-size: 12.5px; border: 1px solid var(--line); border-radius: 99px; padding: 3px 10px; background: var(--ivory); }
  .chat-body { padding: 24px; display: grid; gap: 16px; min-height: 400px; align-content: start; background: var(--ivory); }
  .msg { display: flex; gap: 10px; align-items: flex-start; opacity: 0; transform: translateY(10px); transition: opacity .5s var(--dl), transform .6s var(--ease) var(--dl); }
  .chat.in .msg { opacity: 1; transform: none; }
  .msg.you { justify-content: flex-end; }
  .msg .fav { width: 34px; height: 34px; border-radius: 50%; object-fit: cover; flex: none; border: 1px solid var(--line); }
  .msg small { display: block; font-size: 12px; font-weight: 600; margin-bottom: 4px; color: var(--ink-2); }
  .msg .b { display: inline-block; max-width: 540px; padding: 11px 15px; border-radius: 14px; font-size: 14.5px; line-height: 1.5; background: var(--white); border: 1px solid var(--line); }
  .msg.you .b { background: var(--ink); color: var(--ivory); border-color: var(--ink); }
  .apcard { max-width: 540px; border: 1px solid var(--line); border-radius: 14px; background: var(--white); overflow: hidden; box-shadow: 0 14px 30px -22px rgba(46,41,38,.4); }
  .aphead { display: flex; justify-content: space-between; gap: 10px; align-items: center; padding: 10px 14px; border-bottom: 1px solid var(--line); font-size: 13.5px; }
  .aphead .tag { font-family: var(--sans); font-weight: 600; font-size: 10px; letter-spacing: .04em; text-transform: uppercase; color: var(--clay); background: rgba(217,119,87,.1); padding: 3px 8px; border-radius: 99px; white-space: nowrap; }
  .apbody { padding: 12px 14px; font-size: 14px; line-height: 1.55; color: var(--ink-2); }
  .apbtns { display: flex; gap: 8px; padding: 0 14px 14px; flex-wrap: wrap; }
  .apbtns span { font-size: 13px; font-weight: 600; padding: 7px 12px; border-radius: 8px; border: 1px solid var(--line); }
  .apbtns span.ok { background: var(--clay); color: #fff; border-color: var(--clay); }
  @media (max-width: 1000px) { .agsig .head { grid-template-columns: 1fr; gap: 18px; } .agsig-grid { grid-template-columns: 1fr; } }
  @media (max-width: 640px) { .chat-body { padding: 16px; min-height: 0; } .agsig { padding-bottom: 80px; } }
'''


# ---------- copy for each agent ----------
AGENTS = [
    dict(
        key="alexander", role_long="Chief of Staff", service_type="AI chief of staff",
        title="AI Chief of Staff for Small Business | Alexander | Morning Telos",
        desc="Meet Alexander, your AI chief of staff. He reads every tool you connect, answers questions with real numbers, plans your week and hands work to the right AI teammate.",
        h1=("Alexander runs", "your empire."), h1_label="Alexander, the AI chief of staff who runs your empire",
        lead="Alexander is your AI chief of staff. Ask him anything about the business and get a straight answer with real numbers. He plans your week and makes sure every job lands with the right teammate.",
        img_alt="Marble statue of Alexander the Emperor in a gold laurel wreath and sunglasses, holding a glowing orb of circuits",
        chips=[("Monday briefing", "sent"), ("Task handed to Midas", "follow up with Dana"), ("Revenue question", "answered"), ("Your week", "5 priorities set")],
        stall_head='Everything runs <span class="clay">through you.</span>',
        stall_lead="You're the only one who sees the whole picture. So every question and every decision ends up on your desk at 9 PM.",
        meter=("Owner load", "30,52,74,94", ["Fine", "Stretched", "Burned out"]),
        problems=[
            (I["user"], "Every question lands on you", "Did that client pay? Where are we on the Reyes job? Your phone buzzes all day because nobody else can see it all.", VIZ_YOU),
            (I["grid"], "Answers hide in ten tabs", "Sales in the CRM, money in Stripe, meetings in the calendar. One simple answer takes twenty minutes of digging.",
             viz_data(["CRM", "Stripe", "Gmail", "Calendar", "Sheets"], "One answer", BIG["chart"])),
            (I["cal"], "Mondays start on fire", "The week fills up with whatever is loudest, and the work that grows the business slips again.",
             viz_week([("Mon", 90), ("Tue", 75), ("Wed", 85), ("Thu", 70), ("Fri", 95)], "Example: hours spent on urgent work.")),
            (I["chat"], "Tasks fall through the cracks", "You ask for a follow-up in passing. A week later, nobody sent it and the lead went cold.",
             viz_chat(["Can someone follow up with Dana?", "Did the quote go out?", "Who is posting this week?", "Did we answer that review?"], "4 tasks, no owner")),
        ],
        cards_head='What Alexander <span class="clay">does.</span>',
        cards_lead="One teammate who sees every tool and every teammate. You get answers and a plan without the digging.",
        cards=[
            ("Answers with real numbers", "Ask anything about the business. He checks your connected tools and replies with the facts.", ["Revenue", "Pipeline", "Bookings"], I["chart"]),
            ("Hands off tasks", "Tell him what you need. He picks the right teammate and tracks it until it is done.", ["Midas", "Irene", "Cleo"], I["send"]),
            ("Plans your week", "Every Monday he lays out what matters most and who does each part.", ["Priorities", "Owners", "Dates"], I["cal"]),
            ("Weekly report", "A short report on what moved, why it moved and what your team got done.", ["Wins", "Risks", "Next steps"], I["doc"]),
            ("Spots what slipped", "An unpaid invoice or a lead with no reply? He notices and tells you.", ["Alerts", "Follow-ups"], I["bell"]),
            ("Read-only by design", "Alexander looks but never touches. He can't send, change or delete anything.", ["Safe", "No sends"], I["shield"]),
        ],
        sig_head='Ask him <span class="clay">anything.</span>',
        sig_lead="Talk to him like your sharpest manager. He answers from your own tools, then gets the right teammate moving.",
        profile=dict(good="Seeing the whole business at once and keeping the team on track.", tools=["Every tool you connect"],
                     says="The empire is in order.", fact="Reads every report before breakfast. Has never touched a send button."),
        chat=[
            ("you", "How did we do this week?"),
            ("ag", "Good week. Revenue is $18,400, up 12% from last week. Three quotes are still open, and the oldest is 6 days old."),
            ("ag", "I asked Midas to follow up with Dana Reyes today. Want me to plan next week?"),
            ("you", "Yes, plan it."),
            ("card", "Next week's plan", "1. Close the Reyes quote (Midas)<br>2. Answer 4 open reviews (Irene)<br>3. Post 3 times on Instagram (Leo)", ["Approve", "Edit"]),
        ],
        outc_head='What Alexander <span class="clay">is built for.</span>',
        outcomes=[(1, "chat", "to ask anything about your business"), (7, "teammates", "he can hand work to"), (1, "plan", "for your week, every Monday"), (0, "changes", "made to your tools by him")],
        outc_note="What Alexander is built to do. He reads your tools and never changes them.",
        how_head='Hire Alexander in <span class="clay">four steps.</span>',
        step_names=["Hire", "Connect", "Ask", "Lead"],
        how_steps=["Start a free trial and say hi to Alexander in chat.", "Connect the tools you already use, like Gmail, Stripe and your CRM.",
                   "Ask your first question. He answers and suggests who should act.", "Each week he plans with you and keeps the whole team on track."],
        faq_title="Questions about Alexander",
        faqs=[
            ("What is an AI chief of staff?", "An AI teammate that sees across your business tools, answers questions, plans your week and hands work to the right person. Alexander does that for small business owners."),
            ("Can Alexander send emails or change things?", "No. Alexander is read-only. When something needs doing, he hands it to the teammate for that job, and they ask for your OK before anything goes out."),
            ("What tools can he see?", "Any tool you connect to Morning Telos, like Gmail, Outlook, Google Calendar, your CRM and Stripe. He only sees what you connect."),
            ("How is this different from ChatGPT?", "ChatGPT doesn't know your business. Alexander reads your own tools, remembers what you tell him and works with a team that can act on it."),
            ("Is my data safe?", "Your workspace is private to your business. Other customers can never see your data, and you can disconnect a tool at any time."),
            ("Do I need the other AI employees?", "No, but Alexander gets more done with them. He hands sales to Midas, support to Irene and scheduling to Cleo."),
        ],
        final_line="Ask Alexander one question about your business. You'll wonder how you ran it without him.",
    ),
    dict(
        key="midas", role_long="Sales Rep", service_type="AI sales representative",
        title="AI Sales Rep for Small Business | Midas | Morning Telos",
        desc="Meet Midas, your AI sales rep. He replies to new leads, books the call, follows up every quote and keeps your CRM up to date. Nothing goes out until you approve it.",
        h1=("Midas turns leads", "into gold."), h1_label="Midas, the AI sales rep who turns leads into gold",
        lead="Midas is your AI sales rep. He answers new leads in minutes, books the call and follows up on every quote, so no deal dies in your inbox. Nothing goes out until you approve it.",
        img_alt="Marble statue of Midas the Merchant with an earbud, flipping a glowing gold coin above brass scales",
        chips=[("New lead", "reply drafted"), ("Quote follow-up", "day 3, needs you"), ("Call booked", "Thu 10:00 AM"), ("CRM", "updated")],
        stall_head='Leads go cold <span class="clay">while you work.</span>',
        stall_lead="You're on a job, with a client or finally at dinner. By the time you reply, the lead has already hired someone else.",
        meter=("Leads going cold", "22,46,70,92", ["Warm", "Cooling", "Lost"]),
        problems=[
            (I["clock"], "The first to reply wins", "Most people hire whoever gets back to them first. A reply tomorrow is often a reply to nobody.",
             viz_resp("Reply tomorrow", "18 h", "Midas drafts", "minutes", "Fast replies win more jobs.")),
            (I["money"], "Quotes vanish into silence", "You send a price and hear nothing back. Nobody follows up, so the deal fades away.",
             viz_chat(["Quote sent: $4,200", "No reply", "Still no reply", "They went with someone else"], "0 follow-ups sent")),
            (I["list"], "Your CRM is a guess", "Notes live in your head and your inbox. The pipeline never matches what's really going on.",
             viz_data(["Gmail", "Calls", "Calendar", "Notes", "Forms"], "Your CRM", BIG["crm"])),
            (I["user"], "You are the whole sales team", "Every reply and follow-up waits until you find a spare minute. Spare minutes are rare.", VIZ_YOU),
        ],
        cards_head='What Midas <span class="clay">does.</span>',
        cards_lead="He works every lead from the first hello to the signed deal, in your voice.",
        cards=[
            ("Replies to new leads", "He drafts a reply to every new lead within minutes, with your prices and your tone.", ["Email", "Web forms"], I["mail"]),
            ("Books the call", "He finds open times in your calendar and sends the invite once you approve.", ["Google Calendar", "Calendly"], I["cal"]),
            ("Follows up every quote", "Day 3, day 7, day 14. No quote gets forgotten.", ["Follow-ups", "Reminders"], I["send"]),
            ("Keeps your CRM current", "He adds new leads and logs every email and next step.", ["HubSpot", "Pipedrive", "Salesforce"], I["list"]),
            ("Tracks every lead", "His Leads tab shows each lead, the next step and the date. No CRM needed.", ["Leads tab", "Next steps"], I["target"]),
            ("Never makes things up", "He quotes only your real prices and never promises a discount you didn't approve.", ["Your prices", "Your rules"], I["shield"]),
        ],
        sig_head='A lead comes in. <span class="clay">Midas is on it.</span>',
        sig_lead="He writes the reply, you tap approve, and the lead hears back while they're still looking.",
        profile=dict(good="Fast replies, friendly follow-ups and never letting a quote go cold.", tools=["Gmail", "Outlook", "Calendly", "HubSpot", "Pipedrive"],
                     says="Every lead is gold.", fact="Flips a coin for luck. Never uses it to set prices."),
        chat=[
            ("ag", "New lead from your website. Dana Reyes wants a quote for a kitchen remodel."),
            ("card", "Reply to Dana Reyes", "Hi Dana, thanks for reaching out! We'd love to help with your kitchen. Are you free Thursday at 10 AM or Friday at 2 PM for a quick call?", ["Approve and send", "Edit", "Skip"]),
            ("you", "Approve."),
            ("ag", "Sent. I added Dana to your leads and set a follow-up for Monday if she doesn't reply."),
        ],
        outc_head='What Midas <span class="clay">is built for.</span>',
        outcomes=[(24, "/7", "watching for new leads"), (0, "emails", "sent without your OK"), (3, "follow-ups", "planned for every open quote"), (1, "list", "of every lead and next step")],
        outc_note="What Midas is built to do. Results depend on your leads and your market.",
        how_head='Hire Midas in <span class="clay">four steps.</span>',
        step_names=["Hire", "Connect", "Approve", "Autopilot"],
        how_steps=["Start a free trial and meet Midas in chat.", "Connect your email, your calendar and your CRM if you have one.",
                   "Approve his first replies and follow-ups with one tap.", "Once you trust him, let him run on autopilot."],
        faq_title="Questions about Midas",
        faqs=[
            ("What is an AI sales rep?", "An AI teammate that answers new leads, books calls, follows up on quotes and keeps your CRM up to date. Midas does all of that for small businesses."),
            ("Will Midas send emails without asking me?", "No. Every email waits for your OK. Later, if you want, you can move him to autopilot so he sends on his own."),
            ("What does he connect to?", "Gmail or Outlook for email, Google Calendar or Calendly for calls, and HubSpot, Pipedrive or Salesforce for your CRM."),
            ("I don't have a CRM. Is that OK?", "Yes. Midas keeps a Leads tab with every lead, the next step and the date. For many small businesses, that is all the CRM they need."),
            ("Will he make up prices or promises?", "No. He quotes only prices you gave him or that are in the deal. He never invents a discount, a date or a promise."),
            ("Will it sound like a robot?", "He writes in your voice, using your past emails and the notes you give him. You can edit any draft before it goes out."),
        ],
        final_line="Forward Midas the last lead you didn't get to. See the reply he writes.",
    ),
    dict(
        key="irene", role_long="Customer Support", service_type="AI customer support agent",
        title="AI Customer Support Agent for Small Business | Irene | Morning Telos",
        desc="Meet Irene, your AI customer support agent. She answers customers from your own knowledge in Gmail, Outlook, Zendesk or Help Scout, and hands hard cases to you.",
        h1=("Irene keeps your", "customers happy."), h1_label="Irene, the AI customer support agent who keeps your customers happy",
        lead="Irene is your AI customer support agent. She answers customer emails from your own policies, kindly and fast, and brings you only the ones that really need you.",
        img_alt="Smiling marble statue of Irene the Peacemaker wearing a headset, with her hand on her heart",
        chips=[("Customer email", "answered"), ("Refund request", "sent to you"), ("FAQ", "3 new answers"), ("Inbox", "sorted")],
        stall_head='Support eats <span class="clay">your whole day.</span>',
        stall_lead="The same questions show up every morning. Each answer is small. Together they eat the hours you meant for real work.",
        meter=("Inbox pressure", "28,50,72,93", ["Calm", "Busy", "Drowning"]),
        problems=[
            (I["chat"], "The same five questions", "Hours, prices, where's my order. You type the same answers again and again.",
             viz_chat(["What are your hours?", "Do you take insurance?", "Where is my order?", "What are your hours?"], "12 repeats this week")),
            (I["clock"], "Customers wait, then vent", "A slow reply turns a simple question into a one-star review.",
             viz_resp("Reply when free", "9 h", "Irene drafts", "minutes", "Waiting customers leave.")),
            (I["warn"], "The angry email gets buried", "An upset customer hides between twenty easy ones, and you find it a day too late.",
             viz_week([("Mon", 30), ("Tue", 55), ("Wed", 40), ("Thu", 70), ("Fri", 85)], "Example: unread emails by day.")),
            (I["user"], "Only you know the answers", "Your policies live in your head, so nobody can step in when you're busy.", VIZ_YOU),
        ],
        cards_head='What Irene <span class="clay">does.</span>',
        cards_lead="She answers from what you know, kindly and fast, and knows when to call you.",
        cards=[
            ("Answers customer emails", "She writes replies from your knowledge, in your voice, ready for your OK.", ["Gmail", "Outlook"], I["mail"]),
            ("Works your help desk", "She drafts answers to tickets where your team already works.", ["Zendesk", "Help Scout"], I["chat"]),
            ("Sorts the inbox daily", "Every morning she splits the inbox into what she can answer and what needs you.", ["Sorted", "Flagged"], I["list"]),
            ("Hands hard cases to you", "Refunds, legal questions and upset customers go straight to you.", ["Refunds", "Complaints"], I["heart"]),
            ("Builds your FAQ", "Questions she sees again and again become clear answers you can post.", ["FAQ", "Knowledge"], I["doc"]),
            ("Never guesses", "If your knowledge doesn't have the answer, she asks you instead of making one up.", ["Your policies", "No guessing"], I["shield"]),
        ],
        sig_head='Your inbox, <span class="clay">handled with care.</span>',
        sig_lead="Irene answers the easy ones and brings you the ones that need a human touch.",
        profile=dict(good="Calm, kind answers and knowing when a customer needs you.", tools=["Gmail", "Outlook", "Zendesk", "Help Scout", "Slack"],
                     says="Leave it with me.", fact="Remembers every customer's name. Has never lost her temper."),
        chat=[
            ("ag", "Four new customer emails this morning. I drafted three answers. One is a refund request, so that one is yours."),
            ("card", "Reply to Mark Chen", "Hi Mark, we're open 8 to 6 on weekdays and 9 to 1 on Saturday. You can book online any time. See you soon!", ["Approve and send", "Edit"]),
            ("you", "Send it. What's the refund about?"),
            ("ag", "Jen says her order arrived damaged. I put her photos and order number in your inbox so you can decide."),
        ],
        outc_head='What Irene <span class="clay">is built for.</span>',
        outcomes=[(24, "/7", "reading new customer emails"), (0, "replies", "sent without your OK"), (1, "inbox", "sorted every morning"), (100, "%", "of answers from your own knowledge")],
        outc_note="What Irene is built to do. She answers only from what you teach her.",
        how_head='Hire Irene in <span class="clay">four steps.</span>',
        step_names=["Hire", "Connect", "Approve", "Autopilot"],
        how_steps=["Start a free trial and meet Irene in chat.", "Connect your inbox or help desk and add your policies.",
                   "Approve her first replies and correct anything she gets wrong.", "Let her handle the easy ones on autopilot."],
        faq_title="Questions about Irene",
        faqs=[
            ("What is an AI customer support agent?", "An AI teammate that reads customer messages and writes answers from your own information. Irene does that and sends hard cases to you."),
            ("Where does Irene get her answers?", "From the Knowledge and Memory you give her, plus what the customer wrote. If the answer isn't there, she asks you."),
            ("What does she connect to?", "Gmail or Outlook for email, Zendesk or Help Scout for tickets, and Slack for your team."),
            ("What happens with angry customers or refunds?", "Irene hands refunds, legal questions and upset customers straight to you, with a summary so you can reply fast."),
            ("Will she reply without my OK?", "No. Every reply waits for your approval until you choose to put her on autopilot."),
            ("Can she learn our policies?", "Yes. Add your policies, prices and FAQs to Knowledge. She uses them for every answer and gets better as you correct her."),
        ],
        final_line="Show Irene the question you answer most. See how she handles it.",
    ),
    dict(
        key="cleo", role_long="Scheduling Assistant", service_type="AI scheduling assistant",
        title="AI Scheduling Assistant for Small Business | Cleo | Morning Telos",
        desc="Meet Cleo, your AI scheduling assistant. She finds open times in Google Calendar or Calendly, books meetings and sends invites and reminders after you approve.",
        h1=("Cleo keeps every", "hour in order."), h1_label="Cleo, the AI scheduling assistant who keeps every hour in order",
        lead="Cleo is your AI scheduling assistant. She finds open times, books the meeting and sends the reminder, so you can quit the email back-and-forth for good.",
        img_alt="Marble statue of Cleo the Timekeeper holding a gold pocket watch and a desk calendar",
        chips=[("Meeting booked", "Fri 3:00 PM"), ("Reminder", "sent"), ("Double booking", "avoided"), ("Your week", "at a glance")],
        stall_head='Scheduling steals <span class="clay">hours every week.</span>',
        stall_lead="Five emails to book one call, then a no-show on Tuesday. Small things that add up fast.",
        meter=("Calendar chaos", "24,48,70,90", ["Calm", "Messy", "Chaos"]),
        problems=[
            (I["chat"], "Email tag to find a time", "Does Tuesday work? How about Wednesday? Five emails later, still no meeting.",
             viz_chat(["Does Tuesday work?", "Tuesday is full. Wednesday?", "Morning or afternoon?", "Can we do next week?"], "5 emails, 0 meetings")),
            (I["bell"], "No-shows waste your day", "People forget. Without a reminder, the slot sits empty and the hour is gone.",
             viz_week([("Mon", 40), ("Tue", 65), ("Wed", 35), ("Thu", 80), ("Fri", 55)], "Example: empty slots from no-shows.")),
            (I["warn"], "Two calendars, one of you", "Work and personal calendars never agree. Something always overlaps.",
             viz_resp("Booking by hand", "15 min", "Cleo checks", "1 step", "Every offer checked against your calendar.")),
            (I["user"], "Your week sneaks up on you", "You don't know what's coming until it's already here.", VIZ_YOU),
        ],
        cards_head='What Cleo <span class="clay">does.</span>',
        cards_lead="She runs your calendar like clockwork and never books over another meeting.",
        cards=[
            ("Finds open times", "She checks your calendar and offers times that really work, always with the time zone.", ["Google Calendar", "Calendly"], I["cal"]),
            ("Books meetings", "She sends the invite as soon as you approve it.", ["Invites", "Time zones"], I["send"]),
            ("Sends reminders", "Reminder emails go out before meetings, so people show up.", ["Reminders", "Fewer no-shows"], I["bell"]),
            ("Follows up on forms", "When a form reply lands in your inbox, she follows up and offers a time.", ["Forms", "Follow-ups"], I["doc"]),
            ("Plans your week", "A clear look at your week every Monday, with what to prepare.", ["Your week", "Prep notes"], I["list"]),
            ("Never double books", "She checks your calendar before every offer and never invents a guest or a place.", ["Checked", "Accurate"], I["shield"]),
        ],
        sig_head='Tell her who. <span class="clay">She finds when.</span>',
        sig_lead="Cleo checks your calendar, offers real open times and sends the invite once you say yes.",
        profile=dict(good="Finding the perfect time and making sure people show up.", tools=["Google Calendar", "Calendly", "Gmail", "Outlook"],
                     says="Right on time.", fact="Has never been late. Not once."),
        chat=[
            ("you", "Book a 30 minute call with Sam Patel next week."),
            ("ag", "You're free Tuesday at 10 AM, Wednesday at 2 PM or Friday at 3 PM (Eastern). Should I offer all three?"),
            ("you", "Yes, offer all three."),
            ("card", "Invite to Sam Patel", "Hi Sam, would one of these work for a 30 minute call? Tue 10 AM, Wed 2 PM or Fri 3 PM (ET). Just reply with the one you like.", ["Approve and send", "Edit"]),
        ],
        phone=dict(
            head='Two calls to book? <span class="clay">Just tell Cleo.</span>',
            text=["Booking a call usually means opening your calendar, picking a time and writing the invite. It's a small job, so it's easy to leave until tonight.",
                  "Tell Cleo who you need to see. She checks your calendar, finds times that fit and writes the invites, and they go out once you say yes."],
            you=["Book Maria for a 30 minute walkthrough on Thursday at 2.", "I need a call with Dev this week too. Can you find me a free morning?"],
            reply="You're free at both of these times. Here are the invites, ready for your OK.",
            invites=[("Walkthrough with Maria", "Thu, 2:00 to 2:30 PM ET"), ("Call with Dev", "Wed, 9:30 to 10:00 AM ET")],
        ),
        outc_head='What Cleo <span class="clay">is built for.</span>',
        outcomes=[(0, "double bookings", "she checks before every offer"), (0, "invites", "sent without your OK"), (1, "look", "at your whole week, every Monday"), (24, "/7", "answering booking requests")],
        outc_note="What Cleo is built to do. She works from your real calendar.",
        how_head='Hire Cleo in <span class="clay">four steps.</span>',
        step_names=["Hire", "Connect", "Approve", "Autopilot"],
        how_steps=["Start a free trial and meet Cleo in chat.", "Connect Google Calendar or Calendly, plus your email.",
                   "Approve her first invites and reminders.", "Let her book and remind on autopilot."],
        faq_title="Questions about Cleo",
        faqs=[
            ("What is an AI scheduling assistant?", "An AI teammate that finds open times, books meetings and sends reminders for you. Cleo does that from your own calendar."),
            ("What calendars does Cleo work with?", "Google Calendar and Calendly, plus Gmail or Outlook for invites and reminders."),
            ("Can she double book me?", "No. She checks your calendar before she offers a time and never books over another meeting."),
            ("Does she handle time zones?", "Yes. Every time she offers comes with its time zone."),
            ("Will she send invites without asking?", "No. Every invite and reminder waits for your OK until you put her on autopilot."),
            ("Can she cut down on no-shows?", "She sends reminder emails before meetings, which helps people remember to show up."),
        ],
        final_line="Tell Cleo who you need to meet this week. She'll handle the rest.",
    ),
    dict(
        key="cyrus", role_long="Email Marketer", service_type="AI email marketing",
        title="AI Email Marketing for Small Business | Cyrus | Morning Telos",
        desc="Meet Cyrus, your AI email marketer. He writes campaigns, welcome emails and win-back emails in your voice and sends them from your own Gmail or Outlook after you approve.",
        h1=("Cyrus delivers", "every message."), h1_label="Cyrus, the AI email marketer who delivers every message",
        lead="Cyrus is your AI email marketer. He writes the campaigns you never have time for, in your voice, and sends them from your own inbox after you approve.",
        img_alt="Marble statue of Cyrus the Messenger in a wide hat, with a bronze raven carrying a sealed letter",
        chips=[("Campaign", "written"), ("Test email", "sent to you"), ("Welcome series", "ready"), ("Win-back email", "drafted")],
        stall_head='Your list is <span class="clay">gathering dust.</span>',
        stall_lead="You have hundreds of past customers who liked you. Without a note now and then, they forget you and call someone else.",
        meter=("List going cold", "25,48,72,92", ["Warm", "Fading", "Forgotten"]),
        problems=[
            (I["mail"], "No time to write", "A good campaign takes a whole evening. So it never gets written.",
             viz_resp("Writing it yourself", "3 h", "Cyrus drafts", "minutes", "The campaign you never send earns nothing.")),
            (I["user"], "Happy customers drift away", "They would gladly buy again. Nobody reminds them you exist.",
             viz_week([("Jan", 90), ("Mar", 70), ("May", 50), ("Jul", 35), ("Sep", 20)], "Example: repeat customers when nobody emails them.")),
            (I["chat"], "New signups hear crickets", "Someone joins your list, then hears nothing for months.",
             viz_chat(["New signup: Ana", "New signup: Priya", "New signup: Tom", "New signup: Jordan"], "0 welcome emails sent")),
            (I["grid"], "Email tools feel like homework", "Templates, lists and settings. One more app to learn.", VIZ_TOOLS),
        ],
        cards_head='What Cyrus <span class="clay">does.</span>',
        cards_lead="He writes the emails your customers want to open and sends them the right way.",
        cards=[
            ("Writes campaigns", "Offers, news and updates written in your voice, ready for your OK.", ["Campaigns", "Your voice"], I["mail"]),
            ("Welcome series", "New subscribers get a warm hello and a reason to buy.", ["Welcome", "Onboarding"], I["heart"]),
            ("Win-back emails", "Past customers get a friendly nudge to come back.", ["Win-back", "Repeat sales"], I["up"]),
            ("Sends from your inbox", "Emails go out from your own Gmail or Outlook, a few at a time.", ["Gmail", "Outlook"], I["send"]),
            ("Test first", "You get a test email and approve the campaign before it goes to your list.", ["Test send", "Approval"], I["shield"]),
            ("Clean lists only", "He emails only people who know you or asked to hear from you. Never a bought list.", ["Opt-in", "No spam"], I["list"]),
        ],
        sig_head='Tell him the news. <span class="clay">He writes the letter.</span>',
        sig_lead="Cyrus drafts the campaign, sends you a test, and mails your list once you approve.",
        profile=dict(good="Emails people actually open, sent the right way from your own inbox.", tools=["Gmail", "Outlook"],
                     says="Your letters have flown.", fact="His raven has never lost a letter."),
        chat=[
            ("you", "Write an email about our fall tune-up special. 15% off until Nov 30."),
            ("ag", "Here's a draft for your 412 past customers. I'll send you a test first."),
            ("card", "Campaign: Fall tune-up special", "<b>Subject:</b> Your furnace called. It wants a tune-up.<br><br>Hi Ana, cold weather is coming. Book a tune-up before Nov 30 and save 15%.", ["Send me a test", "Edit"]),
            ("ag", "Test sent to your inbox. Approve it and I'll send to the list a few at a time."),
        ],
        outc_head='What Cyrus <span class="clay">is built for.</span>',
        outcomes=[(1, "test", "email to you before every campaign"), (0, "campaigns", "sent without your OK"), (0, "bought lists", "ever"), (100, "%", "sent from your own inbox")],
        outc_note="What Cyrus is built to do. Results depend on your list and your offer.",
        how_head='Hire Cyrus in <span class="clay">four steps.</span>',
        step_names=["Hire", "Connect", "Approve", "Send"],
        how_steps=["Start a free trial and meet Cyrus in chat.", "Connect Gmail or Outlook and pick your list.",
                   "Read the test email and approve the campaign.", "He sends it from your inbox, a few at a time."],
        faq_title="Questions about Cyrus",
        faqs=[
            ("What is AI email marketing?", "An AI teammate writes your marketing emails and sends them for you. Cyrus writes in your voice and sends from your own inbox."),
            ("Where do the emails come from?", "Your own Gmail or Outlook. Customers see your name and your address."),
            ("Can I see the email before it goes out?", "Yes. Cyrus sends you a test email first, and the campaign goes out only after you approve it."),
            ("Who does he email?", "Only people who know your business or asked to hear from it. He never uses a bought list."),
            ("Why does he send a few at a time?", "Sending slowly from your own inbox helps keep your emails out of spam folders."),
            ("Can he write welcome and win-back emails?", "Yes. He writes welcome emails for new subscribers and win-back emails for past customers."),
        ],
        final_line="Tell Cyrus what's new. He'll write the email your customers actually open.",
    ),
    dict(
        key="leo", role_long="Social Media Manager", service_type="AI social media manager",
        title="AI Social Media Manager for Small Business | Leo | Morning Telos",
        desc="Meet Leo, your AI social media manager. He plans, writes and schedules your posts for Instagram, Facebook, TikTok and more, and reports what works.",
        h1=("Leo tells your", "story every day."), h1_label="Leo, the AI social media manager who tells your story every day",
        lead="Leo is your AI social media manager. He plans a full week of posts, writes them in your voice and schedules them for the best times. You just tap approve.",
        img_alt="Smiling marble statue of Leo the Storyteller juggling Instagram, Facebook and TikTok icons",
        chips=[("This week", "7 posts planned"), ("Instagram post", "needs you"), ("Best time", "Tue 6:00 PM"), ("Monday report", "sent")],
        stall_head='Social media <span class="clay">falls off first.</span>',
        stall_lead="You know you should post. But a customer always comes first, so the feed goes silent for weeks.",
        meter=("Feed going stale", "22,46,70,92", ["Fresh", "Stale", "Silent"]),
        problems=[
            (I["cal"], "Posting when you remember", "A burst of posts, then nothing for a month. Your followers notice.",
             viz_week([("Wk 1", 90), ("Wk 2", 15), ("Wk 3", 4), ("Wk 4", 60), ("Wk 5", 6)], "Example: posts per week without a plan.")),
            (I["chat"], "The blank caption stare", "What do I even post? So you skip it again.",
             viz_chat(["What should I post today?", "Is this photo good?", "What hashtags?", "Maybe tomorrow..."], "0 posts this week")),
            (I["grid"], "Every app wants something else", "Different sizes, different rules, different apps. It adds up to a part-time job.",
             viz_data(["Instagram", "Facebook", "TikTok", "LinkedIn", "YouTube"], "One calendar", BIG["cal"])),
            (I["chart"], "No idea what works", "You post and hope. Nobody tells you which posts brought customers.",
             viz_resp("Guessing", "never", "Leo's report", "weekly", "Know what to post more of.")),
        ],
        cards_head='What Leo <span class="clay">does.</span>',
        cards_lead="He keeps your feed full and your voice steady, without you living on your phone.",
        cards=[
            ("Plans your week", "A full calendar of posts built around your goal.", ["Calendar", "Topics"], I["cal"]),
            ("Writes every post", "Captions in your voice, sized right for each network.", ["Captions", "Hashtags"], I["doc"]),
            ("Schedules at the best times", "Posts go out when your audience is most likely to see them.", ["Scheduling", "Best times"], I["clock"]),
            ("You approve each post", "Approve or skip each post with one tap before it goes live.", ["Approve", "Skip"], I["shield"]),
            ("Works toward a goal", "Set a goal like 1,000 followers by spring. He plans the posts to get there.", ["Goals", "Progress"], I["target"]),
            ("Monday report", "What worked, what didn't and what to post next.", ["Results", "Next steps"], I["chart"]),
        ],
        sig_head='Pick a goal. <span class="clay">Leo plans the posts.</span>',
        sig_lead="He sets a target, writes the week, and you approve or skip each post.",
        profile=dict(good="Turning everyday work into posts people stop scrolling for.", tools=["Instagram", "Facebook", "TikTok"],
                     says="Gather round. I've got a story.", fact="Can juggle three networks at once. Literally."),
        chat=[
            ("you", "I want more followers on Instagram."),
            ("ag", "Let's aim for 1,000 followers by March. I'll post 3 times a week: tips, before-and-after photos and team stories. Here's Tuesday's post."),
            ("card", "Instagram · Tue 6:00 PM", "Before and after: this kitchen went from 1985 to 2026 in 9 days. Swipe to see the change. Thinking about your own? Link in bio.", ["Approve", "Edit", "Skip"]),
            ("ag", "Approved posts go out at the best time. I'll report back Monday."),
        ],
        outc_head='What Leo <span class="clay">is built for.</span>',
        outcomes=[(7, "days", "of posts planned at a time"), (0, "posts", "published without your OK"), (1, "report", "every Monday"), (1, "calendar", "for every network")],
        outc_note="What Leo is built to do. Growth depends on your goal, your posts and your audience.",
        how_head='Hire Leo in <span class="clay">four steps.</span>',
        step_names=["Hire", "Connect", "Approve", "Grow"],
        how_steps=["Start a free trial and meet Leo in chat.", "Connect your social accounts and pick a goal.",
                   "Approve or skip each post he writes.", "He schedules them and reports every Monday."],
        faq_title="Questions about Leo",
        faqs=[
            ("What is an AI social media manager?", "An AI teammate that plans, writes and schedules your social posts. Leo does that in your voice and reports what works."),
            ("Which networks does Leo post to?", "Instagram, Facebook, TikTok and the other networks you connect."),
            ("Will he post without my OK?", "No. Every post waits for you to approve or skip it, unless you put him on autopilot."),
            ("How does he learn my voice?", "From your brand notes, your website and the posts you approve. You can edit any post."),
            ("How often will he post?", "You choose. He suggests a schedule that fits your goal, like three times a week."),
            ("Does he tell me what's working?", "Yes. Every Monday he sends a short report on your results and what to post next."),
        ],
        final_line="Tell Leo your goal for social media. He'll plan your first week of posts.",
    ),
    dict(
        key="theseus", role_long="SEO Specialist", service_type="AI SEO specialist",
        title="AI SEO Specialist for Small Business | Theseus | Morning Telos",
        desc="Meet Theseus, your AI SEO specialist. He finds the keywords people search, plans your content, tracks rankings and checks how you show up in AI answers like ChatGPT.",
        h1=("Theseus gets you", "found."), h1_label="Theseus, the AI SEO specialist who gets you found",
        lead="Theseus is your AI SEO specialist. He learns what your customers type into Google and ChatGPT, then hands you a clear plan to show up when they do.",
        img_alt="Smiling marble statue of Theseus the Librarian in round glasses, with his hand on an open atlas",
        chips=[("Keywords", "42 found"), ("Content plan", "8 pages"), ("ChatGPT", "now names you"), ("Rankings", "tracked weekly")],
        stall_head='Customers search. <span class="clay">They find someone else.</span>',
        stall_lead="Every day, people ask Google and ChatGPT for a business like yours. If you're missing from the answer, a competitor gets the call.",
        meter=("Visibility gap", "26,50,72,92", ["Found", "Hidden", "Invisible"]),
        problems=[
            (I["search"], "Guessing at keywords", "You write pages on a hunch, and nobody searches for them.",
             viz_chat(["plumber near me", "emergency plumber open now", "water heater repair cost", "best plumber in town"], "which ones matter?")),
            (I["spark"], "AI answers name your rivals", "More people ask ChatGPT for a recommendation. Right now it names someone else.",
             viz_resp("Your business", "not named", "Competitor", "named 3x", "AI answers are the new first page.")),
            (I["doc"], "Content happens once a year", "A blog post here and there, with no plan behind it.",
             viz_week([("Q1", 10), ("Q2", 4), ("Q3", 25), ("Q4", 4), ("Q1", 6)], "Example: pages published without a plan.")),
            (I["user"], "SEO reports read like a foreign language", "Agencies send charts you can't read. You're never sure what you're paying for.", VIZ_YOU),
        ],
        cards_head='What Theseus <span class="clay">does.</span>',
        cards_lead="He maps how customers search and tells you exactly what to do next.",
        cards=[
            ("Finds keywords", "The real searches your customers type, with how many people search each one.", ["Keywords", "Search volume"], I["search"]),
            ("Plans your content", "A clear list of pages and posts to write, in order of value.", ["Content plan", "Priorities"], I["list"]),
            ("Checks AI visibility", "He asks AI tools like ChatGPT about your field and tracks if they name you.", ["ChatGPT", "AI answers"], I["spark"]),
            ("Wins AI prompts", "He finds the questions where AI names your rivals and plans how to win them.", ["Prompts", "Competitors"], I["target"]),
            ("Tracks rankings", "See where you rank on Google and how it changes week to week.", ["Google", "Trends"], I["up"]),
            ("Reports in plain English", "No jargon. What changed, why it changed and what to do next.", ["Reports", "Next steps"], I["doc"]),
        ],
        sig_head='He knows where <span class="clay">they&rsquo;re looking.</span>',
        sig_lead="Theseus finds the searches worth winning and turns them into a plan you can act on.",
        profile=dict(good="Mapping how customers search and finding the shortest path to them.", tools=["Google", "ChatGPT", "Arrowsterr"],
                     says="I found where they're looking.", fact="Has read every map ever made. Still asks for directions."),
        chat=[
            ("you", "How do people find a plumber in Austin?"),
            ("ag", "I found 42 searches worth going after. The top two are &ldquo;emergency plumber austin&rdquo; (1,900 a month) and &ldquo;water heater repair austin&rdquo; (880 a month)."),
            ("ag", "I also asked ChatGPT for the best plumber in Austin. It named three businesses, but not you. Here's my plan to fix that."),
            ("card", "Content plan · 8 pages", "1. Emergency plumber in Austin<br>2. Water heater repair in Austin<br>3. How much does a plumber cost in Austin?", ["Approve plan", "Edit"]),
        ],
        outc_head='What Theseus <span class="clay">is built for.</span>',
        outcomes=[(1, "content plan", "built from real searches"), (2, "places", "tracked: Google and AI answers"), (1, "list", "of AI prompts to win"), (0, "jargon", "in his reports")],
        outc_note="What Theseus is built to do. SEO takes time, and results depend on your market.",
        how_head='Hire Theseus in <span class="clay">four steps.</span>',
        step_names=["Hire", "Brief", "Plan", "Rank"],
        how_steps=["Start a free trial and meet Theseus in chat.", "Tell him your business, your area and your top services.",
                   "Review his keyword list and content plan.", "Write the pages from his plan, and he tracks the results."],
        faq_title="Questions about Theseus",
        faqs=[
            ("What is an AI SEO specialist?", "An AI teammate that finds what customers search for, plans your content and tracks where you rank. Theseus also tracks how AI tools like ChatGPT talk about you."),
            ("What is AI visibility?", "How often AI tools like ChatGPT name your business when people ask for a recommendation. Theseus checks it and helps you show up more."),
            ("Does Theseus write the pages too?", "He plans them. He gives you the topics, the searches each page should answer and the order to write them in."),
            ("Do I need to know SEO?", "No. Theseus explains everything in plain English and tells you what to do next."),
            ("How long until I see results?", "SEO takes time, often a few months. Theseus tracks your progress every week so you can see it move."),
            ("Can he replace an SEO agency?", "For many small businesses, yes. Theseus does the research and planning an agency would, at any hour."),
        ],
        final_line="Tell Theseus your top service and your town. He'll show you exactly what people search.",
    ),
    dict(
        key="archon", role_long="Automation Builder", service_type="AI automation builder",
        title="AI Automation Builder for Small Business | Archon | Morning Telos",
        desc="Meet Archon, your AI automation builder. Ask in plain English and he links the apps you already use into automations. He tests each one, and nothing turns on until you approve it.",
        h1=("Archon connects", "your apps."), h1_label="Archon, the AI automation builder who connects your apps",
        lead="Archon is your AI automation builder. Tell him in chat what should happen, like &ldquo;when a form comes in, add the lead to the CRM and email me.&rdquo; He builds it, tests it and turns it on after you say OK.",
        img_alt="Smiling marble statue of Archon the Connector in a leather apron, holding a hammer",
        chips=[("New automation", "ready to review"), ("Test run", "passed"), ("Apps", "hundreds to pick from"), ("Turned on", "after your OK")],
        stall_head='Your apps <span class="clay">don&rsquo;t talk.</span>',
        stall_lead="Your forms, CRM, inbox and spreadsheets each hold part of the picture. You copy data between them by hand, and some of it never makes it across.",
        meter=("Copy and paste", "24,48,72,92", ["Linked", "Patchy", "Manual"]),
        problems=[
            (I["grid"], "Apps that don't share", "A lead fills in your form, and you still have to type it into the CRM.", VIZ_TOOLS),
            (I["clock"], "The same task every day", "Copy the order, update the sheet, send the email. Then do it again tomorrow.",
             viz_week([("Mon", 70), ("Tue", 80), ("Wed", 75), ("Thu", 85), ("Fri", 90)], "Example: time spent moving data by hand.")),
            (I["warn"], "Steps that get missed", "One busy afternoon and a lead never gets a reply or a task never gets made.",
             viz_chat(["new form entry", "added to CRM?", "email sent?", "task made?"], "did it happen?")),
            (I["user"], "Automation tools feel too technical", "Triggers, steps and field maps. Most owners never get past the setup screen.", VIZ_YOU),
        ],
        cards_head='What Archon <span class="clay">does.</span>',
        cards_lead="He links the apps you already use, in plain English, and asks before anything turns on.",
        cards=[
            ("Builds from a chat", "Describe what should happen in your own words. He turns it into an automation.", ["Plain English", "Chat"], I["chat"]),
            ("Connects your apps", "Forms, CRM, email, calendar, spreadsheets and hundreds more apps.", ["CRM", "Email", "Sheets"], I["link"]),
            ("Tests it first", "He runs each automation with sample data so you can see what it will do.", ["Test run", "Preview"], I["target"]),
            ("You approve first", "Nothing turns on until you say so.", ["Approval", "Your OK"], I["shield"]),
            ("Shows every run", "See each automation, when it ran and what it did.", ["Runs", "History"], I["list"]),
            ("Fixes and updates", "Ask for a change in chat and he updates the automation for your OK.", ["Edits", "Updates"], I["up"]),
        ],
        sig_head='Say what should happen. <span class="clay">Archon connects it.</span>',
        sig_lead="He builds the automation, runs a test and waits for your OK before it turns on.",
        profile=dict(good="Getting your apps to pass work to each other, so you stop copying and pasting.", tools=["Forms", "CRM", "Gmail", "Google Sheets"],
                     says="Consider it connected.", fact="Builds bridges on weekends. Between apps on weekdays."),
        chat=[
            ("you", "When someone fills in the form on our site, add them to the CRM and email me."),
            ("ag", "Got it. I'll watch your website form, add each new lead to your CRM as a contact and send you an email with their details. I ran a test with a sample lead and it worked."),
            ("card", "New automation · New form lead", "<b>When</b> a new form entry comes in<br><b>Then</b> add the person to your CRM<br><b>Then</b> email you their name, email and message", ["Approve and turn on", "Edit"]),
            ("ag", "Once you approve, it runs on its own. You can see every run in your workspace."),
        ],
        outc_head='What Archon <span class="clay">is built for.</span>',
        outcomes=[(0, "automations", "turned on without your OK"), (1, "test run", "before each one goes live"), (1, "chat", "to ask for a new automation"), (1, "list", "of every automation and its runs")],
        outc_note="What Archon is built to do. He only connects apps you choose to link.",
        how_head='Hire Archon in <span class="clay">four steps.</span>',
        step_names=["Hire", "Connect", "Approve", "Run"],
        how_steps=["Start a free trial and meet Archon in chat.", "Connect the apps you want him to link.",
                   "Tell him what should happen, then check his test and approve it.", "It runs on its own, and you can see every run."],
        faq_title="Questions about Archon",
        faqs=[
            ("What is an AI automation builder?", "An AI teammate that links your apps so work moves between them on its own. You describe what should happen and Archon builds the automation."),
            ("Which apps does Archon work with?", "Hundreds of apps, including common forms, CRMs, email, calendars and spreadsheets. Ask him in chat if you don't see yours."),
            ("Will he turn anything on without asking?", "No. He shows you what the automation will do and runs a test first. Nothing turns on until you approve it."),
            ("Do I need to know how automation tools work?", "No. You describe the job in plain English, and Archon handles the steps."),
            ("Can I see what my automations did?", "Yes. You can see each automation and every time it ran."),
            ("Does Archon build websites?", "No. Archon links the apps you already use. Your website stays wherever it is today."),
        ],
        final_line="Tell Archon one task you copy between apps every week. He'll show you an automation for it.",
    ),
]


CHIPS = {'alexander': '\n  .chip.f1 { left: -4%; top: 74%; } .chip.f3 { left: 2%; top: 88%; }\n', 'midas': '\n  .chip.f1 { left: -4%; top: 84%; } .chip.f4 { right: -2%; top: 10%; }\n', 'cleo': '\n  .chip.f4 { left: -2%; right: auto; top: 86%; }\n', 'cyrus': '\n  .chip.f1 { top: 2%; }\n', 'theseus': '\n  .chip.f3 { left: auto; right: 0; top: 52%; }\n', 'archon': '\n  .chip.f2 { top: 6%; }\n'}


def make(a):
    k = a["key"]
    n, t, r, slug = next((x[1], x[2], x[3], x[4]) for x in TEAM if x[0] == k)
    p = dict(a)
    p.update(
        slug=slug, section=SECTION, name=f"{n} {t}", title_word=t,
        crumb='<b>AI employees</b>',
        second_cta=(f"See {n} work", "demo"), proof="14 days free. You approve everything before it goes out.",
        img=f"team/{k}.webp", img_h=IMG_H[k], name_full=f"{n}, AI {a['role_long']}",
        audience="Small business owners", signature=signature(dict(a, name=n, title_word=t)), css=CSS + (PHONE_CSS if a.get("phone") else "") + CHIPS.get(k, ""),
        after_stall=phone_section(dict(a, name=n)),
        before_faq=team_strip(k),
    )
    p["name"] = f"{n} {t}"
    p["step_names"] = [f"<h3>{x}</h3>" for x in a["step_names"]]
    return p


def sitemap(urls):
    sm = ROOT / "sitemap.xml"
    x = sm.read_text()
    add = ''.join(f'  <url><loc>{u}</loc></url>\n' for u in urls if u not in x)
    if add:
        sm.write_text(x.replace("</urlset>", add + "</urlset>"))


if __name__ == "__main__":
    urls = []
    for a in AGENTS:
        p = make(a)
        bs.build(p)
        out = ROOT / SECTION / p["slug"] / "index.html"
        html = out.read_text().replace('<div class="free">Free · 30 min</div>', '<div class="free">Free trial</div>')
        html = html.replace("<b>For founders, operators and decision makers.</b>", "<b>Built for owners who wear every hat.</b>")
        out.write_text(html)
        urls.append(f"https://morningtelos.com/{SECTION}/{p['slug']}/")
    sitemap(urls)
