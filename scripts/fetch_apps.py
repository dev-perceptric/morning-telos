#!/usr/bin/env python3
"""Lists every app the Integrations page shows, in scripts/pages/apps.json, with a small logo for each in
site/img/dir/. Run it by hand when the app's lists change, then run scripts/build_solutions.py.

Three kinds of apps:
  chat  connects in one click on the Integrations page in the app: catalog.ts and more.ts in web/src/lib/composio.
  beta  connects in the app too, and nobody on our side has tried it yet: scripts/pages/beta.json, from
        scripts/fetch_catalog.mjs. An app that is also in the next list keeps that page, with its chat actions added.
  auto  connects while Telos builds an automation: the pieces our Activepieces can use (its public list), less the ones
        web/src/lib/automations refuses (BLOCKED_APPS) and the ones that need a sign-in of ours we don't have."""
import io, json, pathlib, re, subprocess, urllib.request
from concurrent.futures import ThreadPoolExecutor
from PIL import Image

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT, PICS, BETA = ROOT / "scripts/pages/apps.json", ROOT / "site/img/dir", ROOT / "scripts/pages/beta.json"
PIECES = "https://cloud.activepieces.com/api/v1/pieces"
OURS = tuple(map(int, re.search(r"activepieces/activepieces:([\d.]+)", (ROOT / "deploy/web-compose.yml").read_text())[1].split(".")))
BLOCKED = set(re.findall(r'"([a-z-]+)"', re.search(r"BLOCKED_APPS[^\[]*\[(.*?)\]", (ROOT / "web/src/lib/automations/flows.ts").read_text(), re.S)[1]))
# Helpers that aren't an app of anyone's, test copies, and a few that aren't for work.
SKIP = set("""activepieces ai assembled binance blockscout chess-com duckdb flow-helper hackernews http-oauth2 json mempool-space poper queue rss video-ai
  activepieces-platform quickbooks-sandbox data-mapper krisp-call hedy manychat-old pdf qrcode text-ai image-ai utility-ai approval bitly-old saastic simplepdf imeetify""".split())
TEXT = {"SHORT_TEXT", "LONG_TEXT", "SECRET_TEXT", "NUMBER", "STATIC_DROPDOWN", "CHECKBOX"}
GROUP = {"mail": "Email and chat", "chat": "Email and chat", "calendar": "Meetings and booking", "meetings": "Meetings and booking", "forms": "Meetings and booking", "crm": "Sales and CRM", "support": "Support",
         "files": "Docs and files", "projects": "Projects", "books": "Finance and stores", "sell": "Finance and stores", "marketing": "Marketing", "ads": "Marketing", "data": "Data", "code": "Engineering", "design": "Design and content", "people": "People and hiring"}
BETA_GROUP = GROUP | {"mail": "Email and chat", "forms": "Forms and surveys", "ai": "AI tools", "other": "More apps"}
KIND = {"SALES_AND_CRM": "Sales and CRM", "CUSTOMER_SUPPORT": "Support", "ACCOUNTING": "Finance and stores", "PAYMENT_PROCESSING": "Finance and stores", "COMMERCE": "Finance and stores", "HUMAN_RESOURCES": "People and hiring",
        "FORMS_AND_SURVEYS": "Forms and surveys", "MARKETING": "Marketing", "COMMUNICATION": "Email and chat", "ARTIFICIAL_INTELLIGENCE": "AI tools", "UNIVERSAL_AI": "AI tools", "DEVELOPER_TOOLS": "Engineering",
        "CONTENT_AND_FILES": "Docs and files", "BUSINESS_INTELLIGENCE": "Data", "PRODUCTIVITY": "Projects"}
WORDS = [("Sales and CRM", r"\bcrm|\bleads?\b|sales|prospect"), ("Support", r"support|helpdesk|help desk|ticket"), ("Finance and stores", r"invoic|account|payment|billing|commerce|store|expense|tax\b|order"), ("People and hiring", r"\bhr\b|recruit|employee|payroll|hiring"),
         ("Meetings and booking", r"meeting|schedul|booking|appointment|calendar"), ("Marketing", r"marketing|social|newsletter|campaign|seo|affiliate|review"), ("AI tools", r"\bai\b|artificial|language model|voice agent|transcri"),
         ("Docs and files", r"document|file|pdf|storage|sign"), ("Email and chat", r"email|sms|messag|chat|whatsapp|phone"), ("Data", r"data|analytic|scrap|search"), ("Projects", r"task|project|productivity|note"), ("Engineering", r"developer|api|code|deploy|monitor")]
# The list's own labels are rough, so these apps get their group, their name or their place outside the list by hand.
MOVE = {n: g for g, names in {
    "People and hiring": """Ashby|BambooHR|Certopus|SkyPrep""",
    "Sales and CRM": """Insightly|Lemlist|Lusha|Wealthbox|Odoo|Bloomerang|Tidely|Kommo|Clearbit""",
    "Finance and stores": """Checkout.com|Razorpay|Billplz|Saleor|Respaid|Onfleet|Zuora|Wayfront|Vouchery|Thankster|Gameball|Mysendingbox""",
    "Projects": """Clockify|Ninox|NocoDB|MotionTools""",
    "Meetings and booking": """SimplyBook.me|Oncehub|SavvyCal|TidyCal|YouCanBookMe|AddEvent|Bookedin|Let's Calendar|Formitable|WaitWhile|Fireflies.ai|tl;dv|Granola|Meetgeek|Fellow.ai|Leexi|Recall.ai""",
    "Forms and surveys": """Wufoo|Formsite|Quizell|Typeform|Zoho Forms|Senja""",
    "Email and chat": """Amazon SES|Respond.io|WhatsScale|Whatsable|Heymarket SMS|Missive|Front|Circle|Call-rounded|TimelinesAI|Manychat|MessageBird|Mailercheck|Clearout|Reoon Email Verifier|seven|Instasent|Contiguity|Azure Communication Services""",
    "Marketing": """SendPulse|Short.io|Serpstat|Beamer|Orimon|Brilliant Directories|Opportify|WhatConverts|Tapfiliate|1ClickImpact|Influencers.club|Socialkit""",
    "Engineering": """Okta|CyberArk|Amazon SQS|Coralogix|LogSnag|RabbitMQ|SwarmNode|Salsa|Couchbase|Segment|Azure Blob Storage|Browse AI""",
    "Docs and files": """Coda|Slite|SignNow|Signrequest|eSignatures|Baserow|AITable|Grist|Retable|Teable|Quickbase|Readwise|Mem|Airparser|Carbone|AltTextify|Qwilr""",
    "Design and content": """Lokalise|Dato CMS|Contentful|Bannerbear|Placid|Robolly|GenerateBanners|Photoroom|Descript|Cloudinary|Scenario|Wistia|WordPress|GhostCMS|Drupal|Total CMS|Klipy|Bumpups|JoggAI|Frame|PeekShot|Softr|Crowdin|Bonjoro""",
    "Data": """SeekTable|Visible|Barcode Lookup|Baremetrics|Fathom Analytics|UXsniff|LiveSession|DigitalPilot|Mindee""",
    "Support": """Pylon|Cody|AskHandle|Chatwoot|Crisp|Jira Service Management""",
    "AI tools": """Airtop|raia|Skyvern|Twin Web Agent|Fragment|Dust|Vapi|Retell AI|Bland AI|OpenMic AI|Insighto.ai|Chatsistant|AI Answer|Chat Data|Fliqr AI|PromptHub|Scrapeless|Apify|VLM Run|SlideSpeak|Magical API|Famulor AI - Voice Agent|Cursor|Base44""",
}.items() for n in names.split("|")}
NAME = {"Zendesk-sell": "Zendesk Sell", "Twitter": "X (Twitter)", "GCloud Pub/Sub": "Google Pub/Sub", "Oncehub": "OnceHub", "Meetgeek": "MeetGeek", "Clicdata": "ClicData", "Telegram Bot": "Telegram", "GhostCMS": "Ghost", "Famulor AI - Voice Agent": "Famulor AI", "ClickSend SMS": "ClickSend", "Heymarket SMS": "Heymarket", "Octopush SMS": "Octopush", "Fillout Forms": "Fillout", "Dato CMS": "DatoCMS", "Line Bot": "LINE"}
DROP = set("""Stable Dffusion web UI|Ethereum Name Service (ENS)|Chainalysis Screening API|ChainAware.AI|Pastebin|Pastefy|MCP Client|AnyHook GraphQL|AnyHook Websocket|Splitwise|Actual Budget|DIMO|AskNews|Gender API|Inbox|Microsoft Teams Bot|Jira Cloud|Jira Data Center|Jira Service Management Operations|QuickBooks Desktop (via Conductor)|Upgrade.chat|Proxycurl|LobsterMail|Mailchain|Flipando AI|Webling|Quickzu|Xquik|Sardis|0CodeKit|Wedof|Fleet|Luxury Presence|ChargeKeep|Trust|Muna|Zoo|Strale|Jungle Grid|GoodMem|Comfy.ICU|DETECTING-AI.COM|Rendex|SlashedCloud|Greip|Letmepost|Sessions.us|GuideLite|Omni""".split("|"))
# What a beta app without a logo shows.
PLAIN = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#8a817c" stroke-width="1.6"><rect x="4" y="4" width="7" height="7" rx="2"/><rect x="13" y="4" width="7" height="7" rx="2"/><rect x="4" y="13" width="7" height="7" rx="2"/><circle cx="16.5" cy="16.5" r="3.5"/></svg>\n'
plain = lambda s: re.sub(r"[^a-z0-9]", "", s.lower())
number = lambda s: tuple(int(x) for x in re.findall(r"\d+", s)[:3])

DRAW = """const { chromium } = require('playwright'), fs = require('fs');
(async () => { const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 72, height: 72 } });
  for (const f of process.argv.slice(1)) {
    await p.setContent('<body style="margin:0"><img style="width:72px;height:72px;object-fit:contain" src="data:image/svg+xml;base64,' + fs.readFileSync(f).toString('base64') + '">');
    await p.waitForFunction(() => document.images[0].naturalWidth > 0);
    await p.screenshot({ path: f.replace(/svg$/, 'png'), omitBackground: true });
  } await b.close(); })()"""


def get(url):
    return urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"}), timeout=40).read()


def signs_in(piece):
    """Whether our screen can log in to it: loginForm in web/src/lib/automations/connect.ts, with no app of ours."""
    auth = piece.get("auth") or []
    auth = auth if isinstance(auth, list) else [auth]
    first = next((a for a in auth if a["type"] in ("SECRET_TEXT", "BASIC_AUTH", "CUSTOM_AUTH")), None)
    if not auth or not first:
        return not auth
    props = (first.get("props") or {}).values() if first["type"] == "CUSTOM_AUTH" else []
    return not any(isinstance(p, dict) and p.get("required") is True and p.get("type") not in TEXT for p in props)


def kind_of(piece):
    cats = [c for c in piece.get("categories") or [] if c in KIND]
    words = f'{piece["displayName"]} {piece["description"]}'.lower()
    if cats:
        return KIND[min(cats, key=list(KIND).index)]
    return next((g for g, r in WORDS if re.search(r, words)), "More apps")


def chat_apps():
    code = 'import {ALL_APPS} from "./web/src/lib/composio/catalog.ts"; console.log(JSON.stringify(ALL_APPS.filter(a=>!a.beta&&(a.managed||a.toolkit==="googlemeet")).map(a=>[a.toolkit,a.name,a.group,a.blurb])))'
    rows = json.loads(subprocess.run(["node", "--no-warnings", "--input-type=module", "-e", code], cwd=ROOT, capture_output=True, text=True, check=True).stdout)
    return [dict(name=n, id=t, group=GROUP[g], line=b, chat=True, logo=f"https://logos.composio.dev/api/{'highlevel' if t == 'highlevel_location' else 'discord' if t == 'discordbot' else t}") for t, n, g, b in rows if t != "googlemeet"]


def main():
    apps = chat_apps()
    # LinkedIn, Instagram and TikTok connect through Social accounts.
    apps += [dict(name=n, id=n.lower(), group="Marketing", line="Plan posts and see how they did.", chat=True, logo=f"https://logos.composio.dev/api/{n.lower()}") for n in ("LinkedIn", "Instagram", "TikTok")]
    have = {plain(a["name"]) for a in apps} | {plain(a["id"]) for a in apps} | {plain(x) for x in ("Microsoft Outlook", "WhatsApp Business", "Microsoft OneDrive", "Microsoft SharePoint", "Microsoft Excel 365", "Zoho CRM", "LeadConnector", "Go High Level", "Instagram for Business", "Facebook Pages", "Facebook Leads", "Google My Business", "ConvertKit", "Discord", "Microsoft Outlook Calendar")}
    for p in json.loads(get(PIECES)):
        slug = p["name"].removeprefix("@activepieces/piece-")
        cats = p.get("categories") or []
        if slug == p["name"] or slug in BLOCKED | SKIP or {"CORE", "FLOW_CONTROL"} & set(cats) or number(p["minimumSupportedRelease"]) > OURS or not signs_in(p) or re.search(r"deprecated|sandbox|legacy", p["displayName"] + p["description"], re.I):
            continue
        name = p["displayName"].strip()
        if name in DROP or {plain(name), plain(slug)} & have:
            continue
        have |= {plain(p["displayName"]), plain(slug)}
        apps.append(dict(name=NAME.get(name, name), id=slug, group=MOVE.get(name) or kind_of(p), line="", chat=False, logo=p["logoUrl"], used=p["projectUsage"]))
    by_name = {plain(a["name"]): a for a in apps} | {plain(a["id"]): a for a in apps if not a["chat"]}
    for kit, b in json.loads(BETA.read_text()).items():
        twin = by_name.get(plain(b["name"])) or by_name.get(plain(kit.removesuffix("_mcp")))
        if twin:
            if not twin["chat"]:
                twin |= dict(kit=kit, by=b["by"])
            continue
        apps.append(dict(name=b["name"], id=kit, group=BETA_GROUP[b["group"]], line="", chat=b["by"] != "ours", beta=True, kit=kit, by=b["by"], logo=f"https://logos.composio.dev/api/{kit}"))
    PICS.mkdir(parents=True, exist_ok=True)

    def picture(a):
        """A 72px logo: an SVG as it is when it's small, the rest as webp. Without one the app is left out."""
        stem = re.sub(r"[^a-z0-9]+", "-", a["id"])
        old = [f for f in (PICS / f"{stem}.svg", PICS / f"{stem}.webp") if f.exists()]
        if old:
            return old[0].name
        try:
            raw = get(a["logo"])
            if b"<svg" in raw[:2000]:
                if len(raw) < 12000 and b"<script" not in raw and b"http" not in raw.replace(b"http://www.w3.org", b""):
                    (PICS / f"{stem}.svg").write_bytes(raw)
                    return f"{stem}.svg"
                png = PICS / f"{stem}.tmp.svg"
                png.write_bytes(raw)
                return png.name
            im = Image.open(io.BytesIO(raw)).convert("RGBA")
            im.thumbnail((72, 72), Image.LANCZOS)
            im.save(PICS / f"{stem}.webp", quality=88)
            return f"{stem}.webp"
        except Exception as e:
            print("no logo:", a["name"], str(e)[:80])
            return "app.svg" if a.get("beta") else None

    with ThreadPoolExecutor(12) as pool:
        for a, pic in zip(apps, pool.map(picture, apps)):
            a["pic"] = pic
    # Big SVGs are drawn small in a browser. Needs Playwright.
    big = [str(f) for f in PICS.glob("*.tmp.svg")]
    if big:
        subprocess.run(["node", "-e", DRAW, *big], check=True)
    for f in map(pathlib.Path, big):
        Image.open(f.with_suffix(".png")).save(PICS / f.name.replace(".tmp.svg", ".webp"), quality=88)
        f.with_suffix(".png").unlink()
        f.unlink()
    for a in apps:
        a["pic"] = a["pic"] and a["pic"].replace(".tmp.svg", ".webp")
        a.pop("logo")
    apps = [a for a in apps if a["pic"]]
    (PICS / "app.svg").write_text(PLAIN)
    for f in {f.name for f in PICS.iterdir()} - {a["pic"] for a in apps}:
        (PICS / f).unlink()
    OUT.write_text("[\n" + ",\n".join(json.dumps(a, ensure_ascii=False) for a in apps) + "\n]\n")
    print(len(apps), "apps,", sum(a["chat"] for a in apps), "in chat")


if __name__ == "__main__":
    main()
