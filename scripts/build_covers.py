#!/usr/bin/env python3
"""Builds the 1200x900 cover for blog posts. Every post gets the same design: dotted paper, a pixel sunrise and a short title.

The short title comes from `cover:` in the post's front matter ("AI email assistants", two to five words).

Usage: python3 scripts/build_covers.py [slug ...]      (no slugs = every post that isn't a draft)
Writes site/img/blog/<slug>.webp and sets image and image_alt in content/blog/<slug>.md. Needs Playwright and Pillow.
"""
import html, json, pathlib, re, subprocess, sys, tempfile
import yaml
from PIL import Image

ROOT = pathlib.Path(__file__).resolve().parent.parent
SITE, CONTENT = ROOT / "site", ROOT / "content" / "blog"
MARK = (SITE / "img" / "telos-stand.svg").read_text().replace('viewBox="0 0 247 262"', 'viewBox="51 82 130 130"')

PAGE = """<!doctype html><meta charset="utf-8">
<link href="https://fonts.googleapis.com/css2?family=Inter:opsz,wght@14..32,300;14..32,500&display=swap" rel="stylesheet">
<style>
*{margin:0;box-sizing:border-box}
body{width:1200px;height:900px;overflow:hidden;position:relative;font-family:Inter,system-ui,sans-serif;color:#2e2926;background:radial-gradient(rgba(46,41,38,.16) 1.1px,transparent 1.3px) 0 0/24px 24px,#fcfbf9}
canvas{position:absolute;inset:0}
.brand{position:absolute;left:72px;top:66px;display:flex;align-items:center;gap:14px;font-size:32px;font-weight:500;letter-spacing:-.02em}
.brand svg{width:56px;height:56px}
h1{position:absolute;left:72px;top:170px;width:1056px;font-weight:300;font-size:118px;line-height:1.03;letter-spacing:-.055em;text-wrap:balance}
</style><canvas id="sun" width="1200" height="900"></canvas><div class="brand">MARK Morning Telos</div><h1>TITLE</h1>
<script>
// The sun is the same on every cover, so the random numbers start from a fixed seed.
let seed = 7; const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const c = document.getElementById('sun').getContext('2d'); c.fillStyle = '#d97757';
for (let i = 0; i < 100; i++) for (let j = 0; j < 75; j++) {
  const x = i * 12 + 6, y = j * 12 + 6, d = Math.hypot((x - 600) / 1.25, y - 930) / 400, r = rand();
  const p = d < .8 ? 1 : Math.max(0, 1 - (d - .8) / .3), size = d < .8 ? 10 : 4 + 6 * p;
  if (r < p * p) c.fillRect(x - size / 2, y - size / 2, size, size);
}
</script>"""

RENDER = r"""
const { chromium } = require('playwright'); const fs = require('fs');
(async () => { const jobs = JSON.parse(fs.readFileSync(process.argv[2])); const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1200, height: 900 } });
  for (const j of jobs) { await p.goto('file://' + j.html, { waitUntil: 'networkidle' });
    await p.evaluate(() => document.fonts.ready); await p.screenshot({ path: j.png }); }
  await b.close(); })();
"""


def front(slug):
    raw = (CONTENT / f"{slug}.md").read_text()
    return raw, yaml.safe_load(re.match(r"^---\n(.*?)\n---\n", raw, re.S).group(1))


def main(slugs):
    slugs = slugs or [f.stem for f in sorted(CONTENT.glob("*.md")) if not f.name.startswith("_") and not front(f.stem)[1].get("draft")]
    missing = [s for s in slugs if not front(s)[1].get("cover")]
    if missing:
        sys.exit("Add a short `cover:` title to: " + ", ".join(missing))
    tmp = pathlib.Path(tempfile.mkdtemp())
    jobs = []
    for s in slugs:
        (tmp / f"{s}.html").write_text(PAGE.replace("MARK", MARK).replace("TITLE", html.escape(front(s)[1]["cover"])))
        jobs.append({"html": str(tmp / f"{s}.html"), "png": str(tmp / f"{s}.png")})
    (tmp / "jobs.json").write_text(json.dumps(jobs)); (tmp / "render.js").write_text(RENDER)
    subprocess.run(["node", str(tmp / "render.js"), str(tmp / "jobs.json")], check=True, cwd=tmp)
    for s in slugs:
        Image.open(tmp / f"{s}.png").convert("RGB").save(SITE / "img" / "blog" / f"{s}.webp", "WEBP", quality=86)
        raw, fm = front(s)
        raw = re.sub(r"(?m)^image: .*$", f"image: /img/blog/{s}.webp", raw, count=1)
        raw = re.sub(r"(?m)^image_alt: .*$", lambda m: "image_alt: " + json.dumps(f"{fm['cover']}, over a pixel sunrise", ensure_ascii=False), raw, count=1)
        (CONTENT / f"{s}.md").write_text(raw)
    print(len(slugs), "covers")


if __name__ == "__main__":
    main(sys.argv[1:])
