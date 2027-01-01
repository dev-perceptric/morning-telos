#!/usr/bin/env python3
"""Builds /terms/ and /privacy/ with the homepage header and footer.
Usage: python3 scripts/build_legal.py"""
import html
import pathlib
import re

ROOT = pathlib.Path(__file__).resolve().parent.parent
SITE = ROOT / "site"
BASE = "https://morningtelos.com"
UPDATED = {"terms": "January 1, 2027", "privacy": "January 1, 2027"}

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
<p class="note">Summary, for convenience only: you own your business data, Telos acts only within your workspace, changes await your approval unless you enable Autopilot, and you may cancel or delete your workspace at any time. The full terms below govern.</p>
<p>These Terms of Service (the "<b>Terms</b>") constitute a binding agreement between Perceptric LLC, a Delaware limited liability company with its registered address at 16192 Coastal Highway, Lewes, Delaware 19958, United States, which operates Morning Telos ("<b>Morning Telos</b>," "<b>we</b>," "<b>us</b>" or "<b>our</b>") and the person or business that accesses or uses the Services ("<b>Customer</b>," "<b>you</b>" or "<b>your</b>"). By creating an account or using the Services, you agree to be bound by these Terms. If you do not agree, you must not use the Services.</p>
<h2>1. Definitions</h2>
<ul><li>"<b>Services</b>" means the Morning Telos application at chat.morningtelos.com, the website at morningtelos.com, and our related extensions, integrations and mobile applications.</li><li>"<b>Telos</b>" means the artificial intelligence assistant made available through the Services.</li><li>"<b>Workspace</b>" means the account environment created for a business within the Services, and "<b>Owner</b>" means the person who created it.</li><li>"<b>Authorized User</b>" means any person invited to a Workspace.</li><li>"<b>Customer Content</b>" means information that you or your Authorized Users submit to the Services, and the output that Telos generates for you.</li><li>"<b>Third-Party Service</b>" means any product or service that we do not operate and that you connect to, or use with, the Services.</li></ul>
<h2>2. Eligibility and accounts</h2>
<p>2.1 <b>Eligibility.</b> You represent that you are at least 18 years of age and that you have the authority to enter into agreements on behalf of the business you represent.</p>
<p>2.2 <b>Account security.</b> You shall provide a valid email address and keep your sign-in credentials confidential.</p>
<p>2.3 <b>Owner's authority.</b> The Owner may add and remove Authorized Users, change the subscription plan and delete the Workspace.</p>
<p>2.4 <b>Responsibility for use.</b> You are responsible for all activity within your Workspace, including the acts and omissions of your Authorized Users.</p>
<h2>3. Trial, subscriptions and fees</h2>
<p>3.1 <b>Free trial.</b> New Workspaces are eligible for a 14-day free trial. No payment card is required. If you select a paid plan during the trial, billing begins when the trial ends.</p>
<p>3.2 <b>Renewal.</b> Paid subscriptions renew automatically each month, and you authorize us to charge the applicable fees, until the subscription is canceled. Payments are processed by Stripe.</p>
<p>3.3 <b>Plan changes.</b> A plan change made within the Services takes effect immediately, and the difference in price is charged or credited on a prorated basis. A change made through the Stripe billing portal takes effect as stated there.</p>
<p>3.4 <b>Usage allowance.</b> Each plan includes an allowance of AI credits for each billing period. When the allowance is exhausted, Telos will pause until the next billing period begins, you upgrade your plan or you purchase additional credits. Unused monthly credits do not carry over to the next period. Purchased credits do not expire.</p>
<p>3.5 <b>Cancellation and refunds.</b> You may cancel at any time in Billing. Your plan remains active until the end of the period for which you have paid. Fees for partial periods are non-refundable, except where applicable law requires otherwise.</p>
<p>3.6 <b>Price changes.</b> We may change our prices upon at least 30 days' prior notice by email.</p>
<h2>4. The Services and artificial intelligence</h2>
<p>4.1 <b>Operation.</b> Telos uses artificial intelligence models to read, draft and take actions in the services that we operate for your business, such as search engine optimization and social media, and in the Third-Party Services you connect.</p>
<p>4.2 <b>Approval.</b> By default, any action by Telos that would publish, schedule, send, delete or otherwise make a change requires your prior approval. If you enable Autopilot, you authorize Telos to take such actions without separate approval.</p>
<p>4.3 <b>Accuracy.</b> Output generated by artificial intelligence may be inaccurate or incomplete. You are responsible for reviewing output before relying on it, and for all content that you approve or publish, including content published under Autopilot.</p>
<p>4.4 <b>No professional advice.</b> Output does not constitute legal, financial, medical or other professional advice.</p>
<h2>5. Acceptable use</h2>
<p>You shall not, and shall not permit any Authorized User to, use the Services to:</p>
<ul><li>violate any applicable law or regulation;</li><li>send spam or other unsolicited communications prohibited by law;</li><li>deceive, defraud or mislead any person;</li><li>infringe or misappropriate the rights of any third party;</li><li>harm any person; or</li><li>interfere with the security or operation of the Services, or gain unauthorized access to them.</li></ul>
<h2>6. Recordings and communications</h2>
<p>Where you record a meeting, or send a communication through the Services, you are responsible for giving all notices and obtaining all consents that applicable law requires.</p>
<h2>7. Customer Content</h2>
<p>7.1 <b>Ownership.</b> As between you and us, you retain all right, title and interest in Customer Content.</p>
<p>7.2 <b>License to us.</b> You grant us a limited, non-exclusive license to host, store, transmit and process Customer Content solely to provide the Services to you. This license ends when the Customer Content is deleted from our systems, including backups.</p>
<p>7.3 <b>Restrictions on us.</b> We do not sell Customer Content, and we do not use it to train artificial intelligence models.</p>
<p>7.4 <b>Privacy.</b> Our <a href="/privacy/">Privacy Policy</a> describes how we handle personal information.</p>
<h2>8. Our intellectual property</h2>
<p>We and our licensors retain all right, title and interest in the Services, excluding Customer Content. Subject to these Terms, we grant you a limited, non-exclusive, non-transferable right to use the Services for your business while your account is active.</p>
<h2>9. Third-Party Services</h2>
<p>Your use of a Third-Party Service is governed by its provider's terms. When you connect one, you authorize us to access it and exchange information with it as needed to provide the Services. We are not responsible for Third-Party Services or their availability.</p>
<h2>10. Availability and changes to the Services</h2>
<p>We use reasonable efforts to keep the Services available, and we back up data nightly. We do not guarantee uninterrupted or error-free operation. We may modify the Services from time to time.</p>
<h2>11. Term, suspension and termination</h2>
<p>11.1 <b>Termination by you.</b> You may delete your Workspace at any time in Settings. The effect of deletion on your data is described in the "Retention and deletion" section of our <a href="/privacy/#retention">Privacy Policy</a>.</p>
<p>11.2 <b>Suspension by us.</b> We may suspend access to the Services if you breach these Terms or fail to pay fees when due.</p>
<p>11.3 <b>Survival.</b> Provisions that by their nature should survive termination shall survive, including those concerning ownership, accrued fees, disclaimers and limitation of liability.</p>
<h2>12. Disclaimer of warranties</h2>
<p><b>To the fullest extent permitted by applicable law, the Services are provided "as is" and "as available," without warranties of any kind, whether express, implied or statutory, including any implied warranties of merchantability, fitness for a particular purpose and non-infringement.</b></p>
<h2>13. Limitation of liability</h2>
<p><b>To the fullest extent permitted by applicable law, (a) we shall not be liable for any indirect damages or lost profits arising out of or relating to the Services or these Terms, and (b) our total aggregate liability shall not exceed the amount you paid us in the three months preceding the event giving rise to the claim.</b></p>
<p>Nothing in these Terms excludes or limits any liability, or any consumer right, that cannot be excluded or limited under applicable law.</p>
<h2>14. Changes to these Terms</h2>
<p>We may amend these Terms from time to time. We will notify the Owner by email of any material change before it takes effect. Your continued use of the Services after the effective date constitutes acceptance of the amended Terms.</p>
<h2>15. Governing law and disputes</h2>
<p>15.1 <b>Informal resolution.</b> Before commencing any formal proceeding, the party raising a dispute shall give the other written notice describing the dispute and the relief sought. The parties shall attempt in good faith to resolve the dispute within 30 days after that notice.</p>
<p>15.2 <b>Governing law.</b> These Terms, and any dispute arising out of or relating to them, are governed by the laws of the State of Delaware, without regard to its conflict of laws principles.</p>
<p>15.3 <b>Jurisdiction.</b> Any dispute not resolved under Section 15.1 shall be brought exclusively in the state or federal courts sitting in New Castle County, Delaware, except where applicable law entitles you to bring it elsewhere.</p>
<h2>16. General provisions</h2>
<p>16.1 <b>Entire agreement.</b> These Terms constitute the entire agreement between you and us concerning the Services.</p>
<p>16.2 <b>Severability.</b> If any provision is held unenforceable, the remaining provisions shall remain in full force and effect.</p>
<p>16.3 <b>No waiver.</b> Our failure to enforce a provision does not constitute a waiver of it.</p>
<p>16.4 <b>Assignment.</b> You may not assign these Terms without our prior written consent. We may assign them in connection with a merger, acquisition or sale of assets.</p>
<h2>17. Contact</h2>
<p>Notices and questions concerning these Terms may be sent to <a href="mailto:meet@morningtelos.com">meet@morningtelos.com</a>, or by mail to Perceptric LLC, 16192 Coastal Highway, Lewes, Delaware 19958, United States.</p>
"""

PRIVACY = """
<p class="note">Summary, for convenience only: we collect what we need to operate your AI assistant, we do not sell your data or train AI models on it, and you may delete it at any time. The full policy below governs.</p>
<p>This Privacy Policy describes how Perceptric LLC, which operates Morning Telos ("<b>Morning Telos</b>," "<b>we</b>," "<b>us</b>" or "<b>our</b>") collects, uses, discloses and retains information in connection with the Morning Telos application, website, extensions, integrations and mobile applications (the "<b>Services</b>"). Capitalized terms not defined here have the meanings given in our <a href="/terms/">Terms of Service</a>.</p>
<h2>1. Information we collect</h2>
<ul><li><b>Account information:</b> your name, email address, business name, website and time zone.</li><li><b>Customer Content:</b> chats, knowledge documents, routines, approvals and other material you submit to the Services.</li><li><b>Email and meeting information:</b> where you use those features, as described in <a href="#email">Section 7</a> and <a href="#meetings">Section 8</a>.</li><li><b>Connected services:</b> information from third-party applications you connect, to the extent needed to perform the work you request.</li><li><b>Usage information:</b> the volume of AI usage in your Workspace, for the purposes of displaying your allowance and billing accurately.</li><li><b>Billing information:</b> your plan and payment status. Payments are processed by Stripe, and we do not receive your full card number.</li><li><b>Security information:</b> records of sign-in attempts and errors.</li></ul>
<h2>2. How we use information</h2>
<p>We use the information described above to:</p>
<ul><li>provide, operate and maintain the Services, including your AI assistant;</li><li>send account communications, such as email verification, password resets and billing notices, along with product tips and reminders, which you may opt out of;</li><li>protect the security of the Services, and diagnose and correct problems; and</li><li>comply with applicable law.</li></ul>
<p>We do not sell your information, use it for advertising or use it to train artificial intelligence models.</p>
<h2>3. How we disclose information</h2>
<p>We disclose information to the following service providers, to the extent needed for the purposes stated:</p>
<ul><li><b>Anthropic</b> (Claude): provides the AI models used by Telos. It receives the information needed to respond to you, such as chats, email and meeting transcripts.</li><li><b>Composio:</b> connects the Services to the applications you choose, such as Gmail, Outlook and Zoom. It holds the sign-in authorization for each application, and information that Telos reads from or sends to those applications passes through it. Composio states that it may retain logs of those requests, including their contents, for up to one year, and that it does not use them to train AI models.</li><li><b>Deepgram:</b> transcribes meeting recordings.</li><li><b>Expo and Apple:</b> deliver notifications from our iPhone application.</li><li><b>Stripe:</b> processes payments.</li><li><b>OVHcloud:</b> provides server hosting.</li><li><b>Amazon Web Services and Resend:</b> deliver account and team email.</li><li><b>Cloudflare:</b> stores encrypted backups.</li><li><b>Arrowsterr and Capybaroar:</b> provide the search engine optimization, AI visibility and social media tools that we operate for your business.</li><li><b>Google Fonts:</b> supplies the fonts displayed on our pages.</li></ul>
<p>We may also disclose information where required by law or legal process, or where you direct us to do so.</p>
<h2 id="retention">4. Retention and deletion</h2>
<ul><li><b>Active Workspaces:</b> we retain information for as long as your Workspace exists, except where this policy states a shorter period.</li><li><b>Expired trials and plans:</b> if your trial or plan ends and you do not select a new one, we delete your SEO work and your social media posts and channels 30 days later. We retain your chats, knowledge and settings.</li><li><b>Deleted Workspaces:</b> when you delete a Workspace, we delete its chats, knowledge, approvals and routines from our live systems immediately. SEO work and social media posts and channels are deleted 30 days later.</li><li><b>Backups:</b> encrypted backups are ordinarily retained for 30 days, after which deleted information is removed from them.</li><li><b>Billing records:</b> we may retain these for longer where the law requires.</li></ul>
<h2>5. Security</h2>
<p>We maintain safeguards designed to protect your information. Passwords are hashed, service keys and backups are encrypted, and each business's data is logically separated, such that Telos can access only your own brand in the services we operate. No method of transmission or storage is completely secure, and we cannot guarantee absolute security.</p>
<h2>6. Your rights and choices</h2>
<p>You may review and edit your information within the Services, download content you have written, and delete your Workspace in Settings. Depending on where you live, applicable law may grant you additional rights, such as the right to access, correct, delete or receive a copy of your personal information, or to object to certain processing. To exercise any of these rights, contact us at <a href="mailto:meet@morningtelos.com">meet@morningtelos.com</a>.</p>
<h2 id="email">7. Email</h2>
<ul><li><b>Connection is optional:</b> you decide whether to connect your own Gmail or Outlook inbox to the Services.</li><li><b>Access:</b> while your inbox is connected, the Services check for new email every few minutes. Claude reads new messages to categorize them and draft replies, and reads a sample of your sent messages so that drafts reflect your writing style.</li><li><b>Information retained:</b> we retain the sender's name and address, the subject, a one-line summary, the assigned label and the draft reply. We delete these 90 days after the last message in the conversation. We also retain a short description of your writing style while your inbox is connected.</li><li><b>Information not retained:</b> we do not store the full text of the emails in your inbox. It is retrieved from Gmail or Outlook when you open a conversation.</li><li><b>Visibility:</b> no other member of your Workspace can view your connected inbox in the Services. If you add an email to a client's Space, your team can view the summary you shared.</li><li><b>Sending:</b> replies from your connected inbox are sent only when you press Send.</li><li><b>Disconnection:</b> when you disconnect your inbox, we delete the information we retained from it and remove the sign-in authorization held by Composio. Labels and drafts already in your inbox, and anything you shared to a Space, will remain.</li></ul>
<p>An administrator may separately connect a business Gmail or Outlook account for the whole team. Telos uses that account when your team asks it to, and information from it may appear in your team's chats.</p>
<h2 id="meetings">8. Meetings</h2>
<ul><li><b>Sources:</b> meeting notes are prepared from a recording you make or upload, a transcript you provide, or a transcript from Google Meet or Zoom where your business has connected it. Telos does not join calls.</li><li><b>Recordings:</b> audio passes through our server to Deepgram for transcription. We do not store the audio. We instruct Deepgram to exclude it from its model improvement program, in which case Deepgram states that it retains the audio only for as long as necessary to process the request.</li><li><b>Information retained:</b> Claude prepares notes from the transcript. We retain the notes, action items, attendees' names and email addresses, and the draft follow-up email. We do not retain the full transcript.</li><li><b>Visibility:</b> all members of your Workspace can view meeting notes, and members with editing rights can delete them.</li><li><b>Consent:</b> you are responsible for notifying participants and obtaining any consent the law requires before you record.</li></ul>
<h2 id="iphone-app">9. iPhone application</h2>
<ul><li><b>Microphone:</b> the application records only after you press Record, and continues while your screen is locked until you stop it. The recording remains on your device until your notes are ready, at which point the application deletes it.</li><li><b>Notifications:</b> if you enable notifications, we store an identifier for your device in order to deliver them. A notification includes the sender's name, may include the email's subject, and may appear on your lock screen. Expo states that it retains notification contents only until delivery. You may disable notifications at any time, and signing out also stops them.</li><li><b>Account deletion:</b> you may delete your account in the application's Settings. This deletes your sign-in, the information retained from your connected inbox, and your device identifier. If you own a Workspace, you must delete it first. Content you shared with a team, such as meeting notes, remains in that team's Workspace.</li></ul>
<h2 id="slack">10. Slack</h2>
<ul><li><b>Connection is optional:</b> an owner or administrator adds Telos to your Slack workspace, and each person links their own account.</li><li><b>Access:</b> Telos reads direct messages sent to it, messages that mention it, and replies in threads in which it is already participating. Claude reads those replies to determine which are intended for Telos. Replies that are not intended for Telos are held in our server's memory for no more than one day, so that Telos can follow the thread, and are never written to our database.</li><li><b>Information retained:</b> messages to Telos and its responses are saved as chats in your Workspace. We also retain your Slack connection key in encrypted form, the name of your Slack workspace and the identifiers of linked accounts.</li><li><b>Information not retained:</b> Slack also transmits to us other messages in channels to which Telos has been added. We discard them, and they are never saved or sent to Claude.</li><li><b>Disconnection:</b> when you disconnect Slack, we delete the connection and the account links. Your chats remain in your Workspace until you delete them.</li></ul>
<h2 id="chrome-extension">11. Chrome extension</h2>
<ul><li><b>User-initiated access:</b> the extension reads a web page only when you click one of its buttons or right-click menu items, and never in the background.</li><li><b>Information transmitted:</b> the content you choose to share (the page's address, title and text, text you selected, a screenshot if you requested one, or the open email in Gmail) is sent to your own Workspace, where Telos uses it to respond to you.</li><li><b>Information retained:</b> page text is saved with your chat and deleted with it. Screenshots are used for a single response and are not stored.</li><li><b>Excluded pages:</b> the extension does not read pages containing a password field, banking and payment pages, password managers or Chrome's own pages.</li><li><b>No actions on your behalf:</b> the extension never clicks, submits or sends anything on a page. You send every email yourself.</li><li><b>Sign-in:</b> you sign in at chat.morningtelos.com. The extension keeps its sign-in in its own storage, and signing out removes it.</li></ul>
<h2>12. Cookies and browser storage</h2>
<p>The application keeps your sign-in and basic preferences in your browser's local storage. It sets a short-lived cookie when you connect Slack, for security purposes. Our website does not use tracking cookies.</p>
<h2>13. Children</h2>
<p>The Services are intended for businesses and are not directed to anyone under 18 years of age.</p>
<h2>14. Changes to this policy</h2>
<p>We may update this Privacy Policy from time to time. The date at the top of this page indicates when it was last revised.</p>
<h2>15. Contact</h2>
<p>Questions or requests concerning this Privacy Policy may be sent to <a href="mailto:meet@morningtelos.com">meet@morningtelos.com</a>, or by mail to Perceptric LLC, 16192 Coastal Highway, Lewes, Delaware 19958, United States.</p>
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
