#!/usr/bin/env python3
"""Builds a custom 1200x900 cover for each blog post from art and screenshots already on the site.

Each cover pairs the post's lead AI employee statue (site/img/team/) with the real screenshots the post
uses: three tools for a list, two tools and a VS badge for a comparison, a homepage and plans page for a
review or pricing post, or the post's own first templates for a template post. Nothing is generated.

Usage: python3 scripts/build_covers.py [slug ...]      (no slugs = every post in docs/blog-queue.csv)
Writes site/img/blog/<slug>.webp and sets image_alt in content/blog/<slug>.md. Needs Playwright and Pillow.
"""
import csv, hashlib, html, io, json, pathlib, re, subprocess, sys, tempfile, urllib.parse
import yaml
from PIL import Image

ROOT = pathlib.Path(__file__).resolve().parent.parent
SITE, CONTENT = ROOT / "site", ROOT / "content" / "blog"
NAMES = {"alexander": "Alexander", "midas": "Midas", "irene": "Irene", "cleo": "Cleo", "cyrus": "Cyrus",
         "leo": "Leo", "theseus": "Theseus", "archon": "Archon"}
KICKER = {"best-of": "Best tools", "alternatives": "Alternatives", "versus": "Comparison", "review": "Review",
          "pricing": "Pricing", "templates": "Templates"}


def esc(s):
    return html.escape(str(s), quote=True)


def domain(url):
    host = urllib.parse.urlparse(url or "").netloc
    return host[4:] if host.startswith("www.") else host


def file_url(web_path):
    return (SITE / web_path.lstrip("/")).as_uri()


def browser(shot, url, cls="", style=""):
    return (f'<div class="br {cls}" style="{style}"><div class="bar"><i></i><i></i><i></i>'
            f'<span>{esc(domain(url))}</span></div><img src="{file_url(shot)}"></div>')


def load(slug):
    raw = (CONTENT / f"{slug}.md").read_text()
    m = re.match(r"^---\n(.*?)\n---\n(.*)$", raw, re.S)
    return raw, yaml.safe_load(m.group(1)), m.group(2)


# Our own products. A review or pricing cover shows the tool the post is about, never one of these.
OURS = r"/(morning-telos|arrowsterr|capybaroar|claritia|omniscient|magpiereply|riselocale|perceptric)[-.]"


def is_plans(shot):
    """A screenshot of a pricing page, saved as <tool>-pricing.webp or <tool>-plans.webp."""
    return bool(re.search(r"-(pricing|plans)\b", shot))


def body_shots(body, fm):
    """Screenshots shown in the body, with the tool's URL when an entry or link names it."""
    out = []
    for alt, path in re.findall(r"!\[([^\]]*)\]\((/img/blog/shots/[^)\s]+)\)", body):
        name = re.sub(r"\s+(homepage|plans page|pricing page|website|app).*$", "", alt, flags=re.I)
        url = ""
        if "morning-telos" in path:
            name, url = "Morning Telos", "https://morningtelos.com/"
        else:
            mm = re.search(r"\[%s\]\((https?://[^)\s]+)\)" % re.escape(name), body)
            url = mm.group(1) if mm else ""
        out.append({"name": name, "shot": path, "url": url, "alt": alt})
    return out


def chips(names, more=0):
    c = "".join(f'<span class="chip">{esc(n)}</span>' for n in names)
    return c + (f'<span class="chip more">+{more} more</span>' if more else "")


def template_card(t, cls, style=""):
    lines = [l.strip() for l in str(t.get("text", "")).strip().splitlines() if l.strip()]
    text, out = "", []
    for l in lines:
        if len(text) + len(l) > 200:
            out.append(l[:max(0, 200 - len(text))].rsplit(" ", 1)[0] + "..."); break
        out.append(l); text += l
    text = "<br>".join(re.sub(r"(\[[^\]]+\])", r'<b>\1</b>', esc(l)) for l in out)
    return (f'<div class="tcard {cls}" style="{style}"><div class="tt">{esc(t.get("title", ""))}</div>'
            f'<div class="tx">{text}</div></div>')


def title_names(fm):
    t = re.split(r"[:(]", fm.get("title", ""))[0]
    if " vs " in t:
        return [x.strip() for x in t.split(" vs ", 1)]
    return [re.sub(r"\s+(Review|Pricing)\b.*$", "", t).strip()]


def compose(slug, typ, fm, body):
    lead = (fm.get("team") or ["alexander"])[0]
    flip = int(hashlib.md5(slug.encode()).hexdigest(), 16) % 2 == 1
    entries = fm.get("entries") or []
    alt_tools, stage, label = [], "", ""
    if typ in ("best-of", "alternatives") and entries:
        tools = [e for e in entries if e.get("name") != "Morning Telos"][:3]
        alt_tools = [t["name"] for t in tools]
        pos = [("back l", "left:0;top:40px;transform:rotate(-5deg)"), ("back r", "right:0;top:60px;transform:rotate(4deg)"),
               ("front", "left:50%;top:170px;transform:translateX(-50%)")]
        stage = "".join(browser(t["shot"], t.get("url"), c, s) for t, (c, s) in zip(tools[1:3] + tools[:1], pos))
        others = [e["name"] for e in entries if e.get("name") != "Morning Telos"]
        label = chips(others[:4], max(0, len(others) - 4))
        kicker = f'{KICKER[typ]} · {len(entries)} tools'
    elif typ == "versus":
        shots = body_shots(body, fm)
        # Homepages first. A tool with only a plans page still gets its window.
        homes = sorted(shots, key=lambda s: is_plans(s["shot"]))
        seen, pair = set(), []
        for s in homes:
            if s["name"] not in seen:
                seen.add(s["name"]); pair.append(s)
        pair = pair[:2]
        tn = title_names(fm)
        for p, n in zip(pair, tn if len(tn) == 2 else []):
            if p["name"] != "Morning Telos" and n != "Morning Telos": p["name"] = p["name"] if p["name"] == n else n
        alt_tools = [p["name"] for p in pair]
        stage = (browser(pair[0]["shot"], pair[0]["url"], "vs l", "left:0;top:110px;transform:rotate(-3deg)") +
                 browser(pair[1]["shot"], pair[1]["url"], "vs r", "right:0;top:190px;transform:rotate(3deg)") +
                 '<div class="vsb">VS</div>') if len(pair) > 1 else \
                browser(pair[0]["shot"], pair[0]["url"], "solo", "left:0;top:90px")  # one site blocks screenshots
        label = chips(alt_tools if len(pair) > 1 else tn)
        kicker = KICKER[typ]
    elif typ in ("review", "pricing"):
        shots = body_shots(body, fm)
        shots = [s for s in shots if not re.search(OURS, s["shot"])] or shots
        home = next((s for s in shots if not is_plans(s["shot"])), shots[0])
        price = next((s for s in shots if is_plans(s["shot"])), None)
        home["name"] = title_names(fm)[0]
        alt_tools = [home["name"]]
        big, small = (price, home) if typ == "pricing" and price else (home, price)
        stage = browser(big["shot"], home["url"], "solo", "left:0;top:90px")
        if small and small["shot"] != big["shot"]:
            stage += browser(small["shot"], home["url"], "mini", "right:0;top:330px;transform:rotate(3deg)")
        label = chips([home["name"], "2027"])
        kicker = KICKER[typ]
    else:  # templates
        groups = [v for v in (fm.get("templates") or {}).values() if v]
        ts = [g[0] for g in groups[:2]][::-1]
        count = sum(len(g) for g in groups)
        stage = "".join(template_card(t, c, s) for t, (c, s) in zip(ts, [
            ("t2", "right:0;top:20px;transform:rotate(4deg)"), ("t1", "left:0;top:200px;transform:rotate(-2deg)")][2 - len(ts):]))
        mm = re.match(r"(\d+)\+", fm.get("title", ""))
        label = chips([f"{mm.group(1) if mm else count}+ templates", "Copy and paste"])
        kicker = KICKER[typ]
    side_statue, side_stage = ("right", "left") if flip else ("left", "right")
    page = f"""<!doctype html><html><head><meta charset="utf-8">
<link href="https://fonts.googleapis.com/css2?family=Inter:opsz,wght@14..32,400;14..32,500;14..32,600;14..32,700&family=Geist+Mono:wght@500&display=swap" rel="stylesheet">
<style>
*{{box-sizing:border-box;margin:0}} body{{width:1200px;height:900px;overflow:hidden;background:#f5f3f2;font-family:Inter,system-ui,sans-serif;color:#2e2926;position:relative}}
.glow{{position:absolute;width:760px;height:760px;border-radius:50%;background:radial-gradient(circle,#f7d9c9 0%,#fcefe9 45%,rgba(245,243,242,0) 70%);bottom:-260px;{side_statue}:-200px}}
.grid{{position:absolute;inset:0;background-image:radial-gradient(rgba(46,41,38,.07) 1.2px,transparent 1.2px);background-size:26px 26px;-webkit-mask-image:linear-gradient(to bottom,#000,transparent 75%)}}
.statue{{position:absolute;bottom:0;{side_statue}:-170px;height:700px;z-index:1;filter:drop-shadow(0 30px 40px rgba(46,41,38,.18))}}
.stage{{position:absolute;{side_stage}:48px;top:100px;width:780px;height:640px;z-index:2}}
.kick{{position:absolute;{side_stage}:56px;top:52px;font-family:"Geist Mono",monospace;font-size:20px;letter-spacing:.14em;text-transform:uppercase;color:#c15f3c;display:flex;gap:12px;align-items:center}}
.kick:before{{content:"";width:28px;height:3px;background:#d97757;display:block}}
.br{{position:absolute;width:560px;background:#fff;border-radius:16px;overflow:hidden;box-shadow:0 34px 70px rgba(46,41,38,.20),0 3px 10px rgba(46,41,38,.10);border:1px solid rgba(46,41,38,.10)}}
.br .bar{{height:34px;display:flex;align-items:center;gap:8px;padding:0 14px;background:#faf9f8;border-bottom:1px solid rgba(46,41,38,.08)}}
.br .bar i{{width:11px;height:11px;border-radius:50%;background:#e2dcd8}} .br .bar i:first-child{{background:#eba48c}}
.br .bar span{{margin-left:10px;font-size:15px;color:#6e6660;background:#fff;border:1px solid rgba(46,41,38,.08);border-radius:20px;padding:3px 14px;max-width:340px;overflow:hidden;white-space:nowrap}}
.br img{{display:block;width:100%;aspect-ratio:16/10;object-fit:cover;object-position:top}}
.br.back{{width:470px;opacity:.97}} .br.front{{width:600px}} .br.vs{{width:470px}} .br.solo{{width:640px}} .br.mini{{width:360px}}
.vsb{{position:absolute;left:50%;top:300px;transform:translateX(-50%);width:120px;height:120px;border-radius:50%;background:#d97757;color:#fff;font-weight:700;font-size:44px;display:flex;align-items:center;justify-content:center;box-shadow:0 18px 40px rgba(193,95,60,.45);border:6px solid #fff;letter-spacing:.02em}}
.tcard{{position:absolute;width:520px;background:#fff;border-radius:18px;padding:30px 34px;box-shadow:0 30px 60px rgba(46,41,38,.18),0 3px 10px rgba(46,41,38,.08);border:1px solid rgba(46,41,38,.10)}}
.tcard .tt{{font-weight:700;font-size:26px;margin-bottom:14px;color:#2e2926}} .tcard .tx{{font-size:21px;line-height:1.5;color:#4a4440}}
.tcard .tx b{{color:#c15f3c;background:#fcefe9;border-radius:6px;padding:0 4px;font-weight:600}} .tcard.t2{{width:520px;opacity:.96}} .tcard.t1{{width:620px}}
.chips{{z-index:3;position:absolute;{side_stage}:56px;bottom:52px;display:flex;flex-wrap:wrap;gap:10px;max-width:720px;justify-content:flex-{"start" if side_stage == "left" else "end"}}}
.chip{{background:#fff;border:1px solid rgba(46,41,38,.14);border-radius:999px;padding:9px 18px;font-size:21px;font-weight:600;box-shadow:0 4px 12px rgba(46,41,38,.06)}}
.chip.more{{background:#2e2926;color:#fff;border-color:#2e2926}}
</style></head><body><div class="glow"></div><div class="grid"></div>
<img class="statue" src="{file_url('/img/team/' + lead + '.webp')}">
<div class="kick">{esc(kicker)}</div><div class="stage">{stage}</div><div class="chips">{label}</div></body></html>"""
    who = NAMES.get(lead, lead.capitalize())
    if typ == "templates":
        alt = f"Statue of {who} beside sample templates from this post"
    elif typ == "versus" and len(alt_tools) == 1:
        other = next((n for n in title_names(fm) if n != alt_tools[0]), "other tool")
        alt = f"Statue of {who} beside a {alt_tools[0]} screenshot and the {other} name"
    elif typ == "versus":
        alt = f"Statue of {who} beside screenshots of {alt_tools[0]} and {alt_tools[1]}"
    elif len(alt_tools) == 1:
        alt = f"Statue of {who} beside screenshots of {alt_tools[0]}"
    else:
        alt = f"Statue of {who} beside screenshots of {', '.join(alt_tools[:-1])} and {alt_tools[-1]}"
    return page, alt


RENDER = r"""
const { chromium } = require('playwright'); const fs = require('fs');
(async () => { const jobs = JSON.parse(fs.readFileSync(process.argv[2])); const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1200, height: 900 } });
  for (const j of jobs) { await p.goto('file://' + j.html, { waitUntil: 'networkidle' });
    await p.evaluate(() => document.fonts.ready); await p.screenshot({ path: j.png }); }
  await b.close(); })();
"""


def main(slugs):
    rows = {r["slug"]: r for r in csv.DictReader(open(ROOT / "docs" / "blog-queue.csv"))}
    if not slugs:
        slugs = [s for s, r in rows.items() if r["status"] in ("published", "scheduled") and (CONTENT / f"{s}.md").exists()]
    tmp = pathlib.Path(tempfile.mkdtemp())
    jobs, alts = [], {}
    for s in slugs:
        raw, fm, body = load(s)
        typ = rows.get(s, {}).get("type") or ("templates" if fm.get("templates") else "best-of")
        page, alt = compose(s, typ, fm, body)
        (tmp / f"{s}.html").write_text(page)
        jobs.append({"html": str(tmp / f"{s}.html"), "png": str(tmp / f"{s}.png")}); alts[s] = alt
    (tmp / "jobs.json").write_text(json.dumps(jobs)); (tmp / "render.js").write_text(RENDER)
    subprocess.run(["node", str(tmp / "render.js"), str(tmp / "jobs.json")], check=True, cwd=tmp)
    for s in slugs:
        Image.open(tmp / f"{s}.png").convert("RGB").save(SITE / "img" / "blog" / f"{s}.webp", "WEBP", quality=86)
        p = CONTENT / f"{s}.md"; raw = p.read_text()
        raw = re.sub(r'(?m)^image_alt: .*$', "image_alt: " + json.dumps(alts[s]), raw, count=1)
        p.write_text(raw)
    print(len(slugs), "covers")


if __name__ == "__main__":
    main(sys.argv[1:])
