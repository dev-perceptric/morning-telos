#!/usr/bin/env python3
"""Checks blog posts against docs/blog-guide.md. Usage: python3 scripts/check_blog.py [slug ...]   (no slugs = every post)

Prints one line per problem and exits 1 if there are any.
"""
import collections, csv, pathlib, re, sys
import yaml

ROOT = pathlib.Path(__file__).resolve().parent.parent
CONTENT, SITE = ROOT / "content" / "blog", ROOT / "site"
SISTERS = {"arrowsterr.com", "capybaroar.com", "tryclaritia.com", "tryomniscient.com", "magpiereply.com", "riselocale.com", "perceptric.com"}
BANNED = r"\b(quietly|delve|unlock\w*|leverag\w+|seamless\w*|robust|game-chang\w+|supercharg\w+|revolutionary|cutting-edge|elevate\w*|obviously|simply|furthermore|moreover|interestingly|thankfully|notably|importantly|essentially|ultimately)\b"
SOURCEY = r"homepage (says|opens)|pricing page (lists|shows|says)|according to its|didn't load|we didn't see|we couldn't|not listed on|falls short|we build|we built|\bour product|as an ai (language )?model|\[(tool|category|slug|n|x|y)\]"
NO_CREDITS = r"\b(no|without|zero) ((seats|limits|caps) or )?(AI |usage )?(credits?|limits?|caps?)\b|unlimited (AI|work|tasks|use)\b"
# Things Morning Telos doesn't do, wherever a post says them (see "message" in section 0 of docs/blog-guide.md).
FALSE_ANYWHERE = [
    (r"Pages built on your own site|sales rep to website builder|\d site builders|Help Scout, Slack, Framer", "says Morning Telos builds or connects to websites"),
    (r"(no|No) (seats or |Actions or )?credits (or agents )?to (track|count|manage)|Flat monthly price, no credits", "says Morning Telos has no credits"),
    (r"(reach|message|tag|send work to) the team[^.\n]{0,90}(in|or|from|and) Slack|and Slack give you more ways", "says you can hand Morning Telos work from Slack"),
]
FALSE_MT = r"(website pages?|builds? (your |a )?(web)?sites?|writes? (web)?site pages?|hosts (your |a )?(web)?site)"
# Owners take it for granted that they get the last word, so the pitch talks about the work (see "message" in section 0 of docs/blog-guide.md).
# Posts for lawyers, lenders and health practices can say who signs off, because their rules call for it.
RETIRED = re.compile(
    r"AI team that does the work\b(?=[^.\n]*(?:\bOK\b|approv))|\bwith (?:your|their|the owner's) (?:OK|okay|approval)\b"
    r"|\b(?:nothing|none of (?:it|them)) (?:goes out|is sent|sends|posts|gets sent|goes live|leaves|switches on|turns on)\b[^.\n]*\b(?:until|without|unless)\b"
    r"|\b(?:wait|waits|waiting|asks?|holds? (?:it|them|each \w+)) for (?:your|their|the owner's) (?:OK|okay|approval|yes|sign-off)\b"
    r"|\bfor you to approve\b|\bready to approve\b|\b(?:tap|press) approve\b")
SIGN_OFF_OK = re.compile(r"law|dent|therap|chiro|med-spa|medical|optom|surgeon|dermat|veterin|mortgage|loomly|planable")
OURS = re.compile(r"\b(?:Morning Telos|Alexander|Midas|Irene|Cleo|Cyrus|Leo|Theseus|Archon)\b|AI team\b")
N_OK = {11, 12, 14, 15, 16}

PAGES_MADE = r"(?i)\b(?:writes?|builds?|publish(?:es)?) (?:and (?:writes?|builds?) )?(?:the|your|those|a|missing|new) (?:\w+ ){0,3}pages?\b(?! (?:you|yourself))"

# The blog uses a plain professional voice. These lines come from the old chatty one.
CHATTY = re.compile(r"(?i)\b(off your plate|shines?|closest thing here|earned the top spot|leads this list\.|eats? your (?:day|evening|week|morning|time)"
    r"|under one roof|without lifting a finger|kind place|deserve an answer|worth knowing about|(?:every|all the) hats?|night job|your future self"
    r"|a good while|in good company|breathing room|sweet spot|sounds? familiar|kitchen table|picture this|swiss army|no-brainer|think back|the trick is)\b")

def retired(slug, raw):
    """Sentences that pitch Morning Telos on the owner's approval. Screenshot captions describe the picture, so they don't count."""
    if SIGN_OFF_OK.search(slug): return []
    others = {str(n) for n in re.findall(r'(?m)^  - name: "?([^"\n]+)', raw)} - {"Morning Telos"}
    out, ours = [], False
    for line in raw.split("\n"):
        if line == "---": ours = False
        elif line.startswith("  - name: "): ours = "Morning Telos" in line
        elif re.match(r"[a-z_]+:", line): ours = line.startswith(("offer", "promo", "manual"))
        if re.match(r"\s*(?:shot|image|url)|!\[|\|", line): continue
        for s in re.split(r'(?<=[.!?]) (?=[A-Z\["])', line):
            m = RETIRED.search(s)
            if m and (ours or OURS.search(s)) and not re.search(r"default|[Aa]utopilot", s) and not any(o in s for o in others): out.append(m.group(0))
    return out


def split(slug):
    m = re.match(r"^---\n(.*?)\n---\n(.*)$", (CONTENT / f"{slug}.md").read_text(), re.S)
    return yaml.safe_load(m.group(1)), m.group(2)


# Morning Telos is one plan: $59 a month with 4,000 credits, or more credits for more (web/src/lib/plans.ts).
OLD_PRICE = re.compile(r"\[\$49(?:/month| a month)?\]\(https://(?:chat\.)?morningtelos\.com[^)]*\)"
                       r"|Morning Telos (?:Starter|Pro)\b"
                       r"|Morning Telos (?:is|costs|charges|starts at|at|from)(?: a flat)? \$49\b"
                       r"|2,400 (?:AI )?credits|Starter \$49/month, Pro \$149/month"
                       r"|Theseus[^.\n]*\bon (?:Starter|Pro)\b")


def old_price(raw):
    return sorted({re.sub(r"\]\(.*", "]", m.group(0))[:60] for m in OLD_PRICE.finditer(raw)})


def check(slug, typ):
    out = []
    try:
        fm, body = split(slug)
    except Exception as e:
        return [f"front matter: {str(e).splitlines()[0]}"]
    raw = (CONTENT / f"{slug}.md").read_text()
    entries = fm.get("entries") or []
    title, desc = str(fm.get("title", "")), str(fm.get("description", ""))
    text = "\n".join([body, desc] + [str(e.get("body", "")) for e in entries] + [f"{f['q']} {f['a']}" for f in fm.get("faqs") or []])
    prose = re.sub(r"\(https?://[^)]*\)|`[^`]*`", "", text)
    if len(title) > 70: out.append(f"title is {len(title)} characters")
    if not 130 <= len(desc) <= 165: out.append(f"description is {len(desc)} characters (140 to 160)")
    if "—" in raw or "–" in raw: out.append("em or en dash")
    # Customer templates may say "our product".
    sourcey = SOURCEY.replace(r"|\bour product", "") if typ == "templates" else SOURCEY
    for pat, what in ((BANNED, "banned word"), (sourcey, "source talk or unfilled bracket")):
        for m in sorted({m.group(0).lower() for m in re.finditer(pat, prose, re.I)}): out.append(f"{what}: {m}")
    # Our plans include a set number of AI credits a month, so we can't say there are none.
    for s in re.split(r"(?<=[.!?])\s+|\n|\|", raw):
        if "Morning Telos" in s and re.search(NO_CREDITS, s, re.I): out.append("says Morning Telos has no credits or limits")
        if re.search(r"Theseus|Arrowsterr", s) and re.search(r"Claude|Perplexity", s) and re.search(r"\b(daily|every day|each day)\b", s, re.I) and not re.search(r"week|most of them", s): out.append("says Claude or Perplexity answers are checked daily (it's weekly)")
    for x in old_price(raw): out.append(f"old Morning Telos price or plan: {x}")
    # The same claim can sit in the sentence after the one that names Theseus.
    for line in raw.split("\n"):
        if not re.search(r"Theseus|Arrowsterr", line): continue
        parts = re.split(r"(?<=[.!?]) ", line)
        for k, x in enumerate(parts):
            near = " ".join(parts[max(0, k - 1):k + 1])
            if re.search(r"Claude|Perplexity", x) and re.search(r"\b(daily|every day|each day|every morning)\b", near, re.I) and not re.search(r"week|most of them", near):
                out.append("may say Claude or Perplexity answers are checked daily (it's weekly)"); break
    if typ != "templates":
        for m in sorted({m.group(0).lower() for m in CHATTY.finditer(prose)}): out.append(f"old chatty voice: {m}")
    for m in retired(slug, raw): out.append(f"pitches Morning Telos on approval: {m}")
    if "**Short answer:**" not in body: out.append("no short answer")
    if len(fm.get("faqs") or []) != 5: out.append(f"{len(fm.get('faqs') or [])} FAQs, needs 5")
    if not fm.get("team"): out.append("no team")
    if "[[OFFER]]" not in body: out.append("no [[OFFER]]")
    if f"utm_medium={slug}" not in raw: out.append("no sign-up link with this slug")
    if typ != "templates" and "## Conclusion" not in body: out.append("no conclusion")
    # The conclusion sets the bar Morning Telos is judged by, and it only plans pages.
    for m in re.finditer(PAGES_MADE, body.partition("## Conclusion")[2]): out.append(f"conclusion says the best tool makes pages: {m.group(0)}")
    # The builder and covers need every image on disk.
    for img in set(re.findall(r"/img/blog/[\w./-]+\.webp", raw)):
        if img != fm.get("image") and not (SITE / img.lstrip("/")).exists(): out.append(f"missing image {img}")
    linked = {d for d in SISTERS if re.search(r"https://(www\.)?" + re.escape(d), raw)}
    if not linked: out.append("no sister product link")
    elif "team behind Morning Telos" not in raw: out.append("sister product without 'the team behind Morning Telos'")
    if linked and f"utm_campaign={slug}" not in raw: out.append("sister link without utm_campaign")
    for e in entries:
        if e.get("name") == "Morning Telos" and re.search(FALSE_MT, str(e.get("body", "")), re.I): out.append("says Morning Telos makes website pages")
    for pat, why in FALSE_ANYWHERE:
        if re.search(pat, raw): out.append(why)
    if typ in ("best-of", "alternatives"):
        n = len(entries)
        nums = set(map(int, re.findall(r"^(\d+) ", title))) | set(map(int, re.findall(r"^(\d+) Best", str(fm.get("list_heading", ""))))) | set(map(int, re.findall(r"^## (\d+) Best", body, re.M)))
        if n not in N_OK: out.append(f"{n} tools, needs 11, 12, 14, 15 or 16")
        if nums != {n}: out.append(f"numbers {sorted(nums)} don't match {n} tools")
        if entries and entries[0].get("name") != "Morning Telos": out.append("Morning Telos isn't #1")
        for name, c in collections.Counter(e.get("name") for e in entries).items():
            if c > 1: out.append(f"{name} listed twice")
        for e in entries:
            b, nm = str(e.get("body", "")), e.get("name")
            for k in ("url", "shot", "known_for", "best_for_short", "price_short", "best_for"):
                if not e.get(k): out.append(f"{nm}: no {k}")
            sec = {h: len(re.findall(r"^\s*- ", s, re.M)) for h, s in re.findall(r"\*\*(Pros|Cons|Pricing)\*\*\s*\n(.*?)(?=\n\s*\*\*(?:Pros|Cons|Pricing)\*\*|\Z)", b, re.S)}
            if sec.get("Pros") != 5: out.append(f"{nm}: {sec.get('Pros', 0)} pros, needs 5")
            if nm != "Morning Telos" and sec.get("Cons") != 3: out.append(f"{nm}: {sec.get('Cons', 0)} cons, needs 3")
            if not sec.get("Pricing"): out.append(f"{nm}: no pricing")
        if "[[ENTRIES]]" not in body or "[[TABLE]]" not in body: out.append("no [[ENTRIES]] or [[TABLE]]")
    if typ == "templates":
        groups = fm.get("templates") or {}
        n = sum(len(g) for g in groups.values())
        m = re.match(r"(\d+)\+", title)
        if not m or int(m.group(1)) > n or int(m.group(1)) < 20 or n - int(m.group(1)) >= 10: out.append(f"title count doesn't fit {n} templates")
        for k in groups:
            if f"[[TPL {k}]]" not in body: out.append(f"group {k} isn't shown")
        for k in re.findall(r"\[\[TPL (\w+)\]\]", body):
            if k not in groups: out.append(f"[[TPL {k}]] has no templates")
    if typ in ("versus", "review", "pricing") and len(re.findall(r"!\[[^\]]+\]\(/img/blog/shots/", body)) < 2: out.append("needs at least 2 screenshots")
    words = len(re.findall(r"\w+", text))
    low = {"best-of": 2500, "alternatives": 2500, "versus": 1300, "review": 1500, "pricing": 1300, "templates": 500}.get(typ, 500)
    if words < low: out.append(f"{words} words, needs {low}")
    return out


def main(slugs):
    rows = {r["slug"]: r for r in csv.DictReader(open(ROOT / "docs" / "blog-queue.csv"))}
    slugs = slugs or [s for s in rows if (CONTENT / f"{s}.md").exists()]
    bad = 0
    for s in slugs:
        for p in check(s, rows.get(s, {}).get("type", "")):
            print(f"{s}: {p}"); bad += 1
    print(f"{len(slugs)} posts, {bad} problems")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
