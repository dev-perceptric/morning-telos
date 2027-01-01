#!/usr/bin/env python3
"""Builds /terms/ and /privacy/ with the homepage header and footer.
Usage: python3 scripts/build_legal.py"""
import html
import pathlib
import re

ROOT = pathlib.Path(__file__).resolve().parent.parent
SITE = ROOT / "site"
BASE = "https://morningtelos.com"
UPDATED = {"terms": "November 17, 2026", "privacy": "January 1, 2027"}

HOME = (SITE / "index.html").read_text()
HEAD = HOME[:HOME.index("<main")]
FOOT = HOME[HOME.index("</main>"):]

STYLE = """<style>
  .legal-page { padding: 56px 0 110px; }
  .legal-page .wrap { max-width: 760px; }
  .legal-page h1 { font-family: var(--serif); font-weight: 500; font-size: clamp(40px, 5vw, 60px); line-height: 1.05; letter-spacing: -.02em; margin: 12px 0 8px; }
  .legal-page .upd { color: var(--ink-4); font-size: 14px; margin-bottom: 32px; }
  .legal-page h2 { font-family: var(--serif); font-weight: 500; font-size: 28px; margin: 36px 0 10px; }
  .legal-page p, .legal-page li { color: var(--ink-2); font-size: 17px; line-height: 1.65; }
  .legal-page p { margin: 0 0 14px; }
  .legal-page ul { margin: 0 0 14px 22px; display: grid; gap: 6px; }
  .legal-page a { color: var(--clay-hover); text-decoration: underline; text-underline-offset: 3px; }
  .legal-page .note { background: var(--ivory-2); border: 1px solid var(--line); border-radius: 14px; padding: 16px 18px; font-size: 15px; color: var(--ink-3); }
</style>"""

TERMS = """
<p class="note">Plain-English summary: you own your business data, Telos only acts inside your workspace, changes wait for your approval unless you turn on Autopilot, and you can cancel or delete your workspace anytime.</p>
<h2>1. Who we are</h2>
<p>Morning Telos ("we", "us") runs the Morning Telos app at chat.morningtelos.com and the website at morningtelos.com. You can reach us at <a href="mailto:meet@morningtelos.com">meet@morningtelos.com</a>.</p>
<h2>2. Your account</h2>
<ul><li>You must give a real email address and keep your password safe.</li><li>You must be at least 18 and able to make agreements for your business.</li><li>The person who creates a workspace is its owner. The owner can add and remove people, change the plan and delete the workspace.</li><li>You are responsible for what happens in your workspace, including what the people you invite do.</li></ul>
<h2>3. Free trial and paid plans</h2>
<ul><li>New workspaces get a 14-day free trial. No card is needed.</li><li>Paid plans renew every month until you cancel. Payments are handled by Stripe.</li><li>Each plan includes an AI allowance for each billing period. When it runs out, Telos pauses until the next period or until you upgrade.</li><li>You can cancel anytime in Billing. Your plan stays active until the end of the period you paid for. We don't give refunds for partial months unless the law requires it.</li><li>We may change prices with at least 30 days' notice by email.</li></ul>
<h2>4. How Telos works</h2>
<ul><li>Telos, your AI assistant, uses AI models to read, write and take actions in the services we run for your business, such as SEO and social media.</li><li>By default, anything that changes something (publishing, scheduling, sending, deleting) waits for your approval. If you turn on Autopilot, it can make changes without asking.</li><li>AI can make mistakes. Check important work before you approve it. You are responsible for content you approve or publish.</li><li>Don't use the app to break the law, send spam, mislead people, infringe others' rights or harm anyone.</li></ul>
<h2>5. Your content</h2>
<p>You own the information you add and the content Telos creates for you. You give us permission to store and process it only to run the service for you. We don't sell your data, and we don't use it to train AI models.</p>
<h2>6. Availability</h2>
<p>We work to keep the app running and back up data every night, but we can't promise it will never go down. We may update the app over time.</p>
<h2>7. Ending your account</h2>
<p>You can delete your workspace anytime in Settings. That deletes its chats, knowledge, approvals and routines from our live systems right away, and from backups within 30 days. We may suspend accounts that break these terms or don't pay.</p>
<h2>8. Liability</h2>
<p>The app is provided "as is." To the extent the law allows, we are not liable for indirect or lost-profit damages, and our total liability is limited to what you paid us in the 3 months before the claim.</p>
<h2>9. Changes</h2>
<p>We may update these terms. If a change is important, we'll email the workspace owner before it takes effect.</p>
"""

PRIVACY = """
<p class="note">Plain-English summary: we collect only what we need to run your AI assistant, we never sell your data, we don't train AI on it, and you can delete it anytime.</p>
<h2>What we collect</h2>
<ul><li><b>Account details:</b> your name, email, business name, website and time zone.</li><li><b>What you put in the app:</b> chats, knowledge docs, routines and approvals.</li><li><b>Email and meetings, if you use those features:</b> see <a href="#email">Your email</a> and <a href="#meetings">Your meetings</a> below.</li><li><b>Other apps you connect:</b> what Telos needs from them to do the work you ask for.</li><li><b>Usage:</b> how much AI your workspace uses, so we can show your allowance and bill correctly.</li><li><b>Billing:</b> handled by Stripe. We see your plan and payment status, not your full card number.</li><li><b>Security logs:</b> sign-in attempts and errors, to keep the app safe.</li></ul>
<h2>How we use it</h2>
<ul><li>To run your AI assistant and the services we operate for your business.</li><li>To send account emails, like email verification, password resets and billing notices.</li><li>To keep the app secure and fix problems.</li></ul>
<p>We don't sell your data, we don't use it for ads, and we don't use it to train AI models.</p>
<h2>Who helps us run the service</h2>
<ul><li><b>Anthropic</b> (Claude): the AI models Telos uses. It receives what Telos needs to answer you, such as your chats, email and meeting transcripts.</li><li><b>Composio:</b> connects Telos to the apps you choose, like Gmail, Outlook and Zoom. It holds the sign-in for each app, and what Telos reads or sends there passes through it. Composio says it may keep logs of those requests, including their contents, for up to a year, and that it doesn't train AI on them.</li><li><b>Deepgram:</b> turns meeting recordings into text.</li><li><b>Expo and Apple:</b> deliver alerts from our iPhone app.</li><li><b>Stripe:</b> payments.</li><li><b>OVHcloud:</b> our servers.</li><li><b>Amazon Web Services and Resend:</b> account and team emails.</li><li><b>Cloudflare:</b> encrypted backups.</li><li><b>Arrowsterr and Capybaroar:</b> SEO, AI visibility and social media tools we run for your business.</li><li><b>Google Fonts:</b> fonts on our pages.</li></ul>
<h2>How we protect it</h2>
<ul><li>Passwords are hashed. Service keys are encrypted.</li><li>Each business's data is kept separate, and Telos can only reach your own brand in the services we run.</li><li>Backups are encrypted and kept for 30 days.</li></ul>
<h2>How long we keep it</h2>
<p>As long as your workspace exists. If your trial or plan ends and you don't pick a new one, we delete your SEO work and your social media posts and channels 30 days later, and we keep your chats, knowledge and settings. When you delete it, we delete your data from live systems right away and from backups within 30 days. Billing records may be kept longer where the law requires.</p>
<h2>Your choices</h2>
<p>You can see and edit your information in the app, download what you've written, and delete your workspace in Settings. For anything else, email <a href="mailto:meet@morningtelos.com">meet@morningtelos.com</a>.</p>
<h2>Cookies</h2>
<p>The app uses one cookie to keep you logged in. Our website doesn't use tracking cookies.</p>
<h2 id="email">Your email</h2>
<ul><li><b>Only if you connect it:</b> you choose whether to connect your own Gmail or Outlook inbox to the Inbox page.</li><li><b>What Telos reads:</b> it checks for new email every few minutes, and Claude reads it to sort it and draft replies. Claude also reads some of your sent email, so your drafts sound like you.</li><li><b>What we keep:</b> the sender's name and address, the subject, a one-line summary, the label and the draft. We delete these 90 days after the last message in the conversation. We also keep a short note on how you write while your inbox is connected.</li><li><b>What we don't keep:</b> the full text of the emails in your inbox. It stays in Gmail or Outlook, and we read it from there when you open a conversation.</li><li><b>Who can see it:</b> only you. If you add an email to a client's Space, your team can see the summary you shared.</li><li><b>Sending:</b> replies from your inbox go out only when you press Send.</li><li><b>When you disconnect:</b> we delete what we kept and remove the sign-in at Composio. Labels and drafts already in your inbox stay there, along with anything you shared to a Space.</li></ul>
<p>An admin can also connect the business's Gmail or Outlook for the whole team. Telos uses that one when your team asks it to, and what it finds can appear in your team's chats.</p>
<h2 id="meetings">Your meetings</h2>
<ul><li><b>Where notes come from:</b> a recording you make or upload, a transcript you add, or a transcript from Google Meet or Zoom if your business connects it. Telos never joins a call.</li><li><b>Recordings:</b> the audio passes through our server to Deepgram, which turns it into text. We don't store the audio, and we ask Deepgram to leave it out of its AI training program and keep it only as long as it takes to do the work.</li><li><b>What we keep:</b> Claude writes the notes from the transcript. We save the notes, to-dos, names and email addresses of the people there, and the follow-up email. We don't save the full transcript.</li><li><b>Who can see them:</b> everyone in your workspace can read the notes, and editors can delete them.</li><li><b>Before you record:</b> please make sure everyone in the meeting knows and agrees. Many places require this by law.</li></ul>
<h2 id="iphone-app">The iPhone app</h2>
<ul><li><b>Microphone:</b> the app records only after you press Record, and it keeps recording with your screen locked until you stop. The recording stays on your phone until your notes are ready, and then the app deletes it.</li><li><b>Alerts:</b> if you turn them on, we save an address for your phone so we can tell you when a reply is ready. An alert shows the sender's name and may show the subject, and it can appear on your lock screen. Expo and Apple deliver it, and Expo says it keeps the contents only until it's delivered. You can turn alerts off anytime, and signing out stops them too.</li><li><b>Deleting your account:</b> you can do this in the app's Settings. It deletes your sign-in, your connected inbox with everything we kept from it, and your phone's address. If you own a workspace, you'll need to delete that first. Work you shared with a team, like meeting notes, stays in their workspace.</li></ul>
<h2 id="slack">Telos in Slack</h2>
<ul><li><b>Only if you connect it:</b> an owner or admin adds Telos to your Slack, and each person links their own account.</li><li><b>What Telos reads:</b> direct messages sent to it, messages that mention it, and replies in threads it's already part of. Claude reads those replies to tell which ones are meant for Telos. The ones that aren't stay in our server's memory for a day at most, so Telos can follow the thread, and never go in our database.</li><li><b>What we keep:</b> messages to Telos and its answers are saved as chats in your workspace. We also save your Slack's connection key, encrypted, along with the name of your Slack and the IDs of linked accounts.</li><li><b>What we don't save:</b> Slack also sends us the other messages in channels you add Telos to. We drop them, and they're never saved or sent to Claude.</li><li><b>When you disconnect:</b> we delete the connection and the account links. Your chats stay in your workspace until you delete them.</li></ul>
<h2 id="chrome-extension">The Chrome extension</h2>
<ul><li><b>Only on your click:</b> it reads a web page only when you click a button or a right-click item in it, never in the background.</li><li><b>What it sends:</b> what you chose to share (the page's address, title and words, text you selected, a screenshot if you asked for one, or the open email in Gmail) goes to your own workspace, where Telos uses it to answer you.</li><li><b>What we keep:</b> page text is saved with your chat, like any message, and is deleted with it. Screenshots are used for that one answer and are not stored.</li><li><b>What it never reads:</b> pages with a password box, bank and payment pages, password managers and Chrome's own pages.</li><li><b>What it never does:</b> it never clicks, submits or sends anything on a page. You send every email yourself.</li><li><b>Sign-in:</b> you sign in on chat.morningtelos.com. The extension keeps its sign-in in its own storage, and Sign out removes it.</li></ul>
"""


def page(slug, title, desc, h1, body):
    head = re.sub(r"<title>.*?</title>", f"<title>{html.escape(title)}</title>", HEAD, count=1)
    head = re.sub(r'<meta name="description" content="[^"]*">', f'<meta name="description" content="{html.escape(desc)}">', head, count=1)
    head = head.replace("</head>", f'<link rel="canonical" href="{BASE}/{slug}/">\n{STYLE}\n</head>', 1)
    main = f'<main id="top" class="legal-page"><div class="wrap"><span class="eyebrow">Legal</span><h1>{h1}</h1><p class="upd">Last updated {UPDATED[slug]}</p>{body}</div></main>'
    out = SITE / slug / "index.html"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(head + main + FOOT[len("</main>"):])
    print("built", out.relative_to(ROOT))


page("terms", "Terms of Service | Morning Telos", "The terms for using Morning Telos, the AI assistant for your whole company.", "Terms of Service", TERMS)
page("privacy", "Privacy Policy | Morning Telos", "What Morning Telos collects, how we use it, and how you control it.", "Privacy Policy", PRIVACY)
