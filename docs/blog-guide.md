# Morning Telos blog guide

How every post in `docs/blog-queue.csv` gets written. When a post is written and checked, set its row's `status` to `written`. When it goes live, set it to `published` and fill `published_url`. Built from Perceptric's Listicle Content Structure Guideline (https://claude.ai/artifact/ArhYY4bMAvD4VxzqzoRkkJ) and the Omniscient blog skills (`blog-voice`, `blog-alternatives-post`, `blog-tool-review`, `docs/blog-title-guide.md` in perceptric/omniscient-site), changed for Morning Telos. `content/blog/_TEMPLATE_SPEC.md` still holds the file format and the shortcodes.

## 0. Start from a template

Copy the template for the post's type from `content/blog/_templates/` to `content/blog/<slug>.md`, fill every [bracket] and delete the `#` comment lines. Files in `_templates/` are never built.

| Queue type | Template | Category |
|---|---|---|
| best-of | `best-of.md` | `best-tools` |
| alternatives | `alternatives.md` | `alternatives` |
| versus | `versus.md` | `comparisons` |
| review | `review.md` | `reviews` |
| pricing | `pricing.md` | `reviews` |
| templates | `templates.md` | `templates` |

Run `python3 scripts/build_blog.py` and open the post before you merge.

Morning Telos's message: **an AI team for sales, support, scheduling and marketing, so your business starts every day ahead.**

State it plainly and adapt it to the post: name the AI employee, the task, and the result. "Midas, the AI sales rep, replies to new leads and follows up on open quotes." Don't paste the same pitch sentence into two posts.

Don't pitch the owner's approval. People expect the last word on anything sent in their name, so "with your OK", "waits for your approval" and "nothing goes out until you approve it" sell nothing. Say it once, plainly, only when a reader asks ("Will AI send without me?") or when their job calls for sign-off (lawyers, lenders, health practices). `scripts/check_blog.py` fails posts that slip back.

Facts we may state: 8 AI employees (Alexander, Midas, Irene, Cleo, Cyrus, Leo, Theseus, Archon), 14-day free trial with no card, one plan at $59/month. The price is flat for the whole workspace and includes 4,000 AI credits a month. Teams that need more can pick 10,000 for $149/month or 20,000 for $295/month, and optional top-ups start at $20. There are no Starter or Pro plans any more, so never say there are no credits or limits. The team works in email, calendar, CRM, help desk, social posts and search. Archon the Connector builds automations that link hundreds of apps, and nothing turns on without the owner's OK. Owners see each automation and its runs. Morning Telos doesn't build, write or host websites or site pages. No phone answering or texting. Sign-up link: `https://chat.morningtelos.com/#signup?utm_source=article&utm_medium=<slug>`.

Health practices (dentists, doctors, therapists, chiropractors, physical therapists, optometrists, med spas): we haven't confirmed that Morning Telos or its sister products sign a HIPAA business associate agreement. So pitch them for topics, social posts, general questions (hours, location, plans accepted) and marketing to the public. Don't say they handle patient emails, records, reminders or medical messages. List "Ask us about a HIPAA agreement before you share patient details" as a con for Morning Telos, and say the same for a sister product if patients would type or speak to it.

Networks: Leo publishes through Capybaroar, so both post to the same places: Instagram, Facebook Pages, LinkedIn profiles and Pages, X, TikTok, YouTube, Threads and Pinterest for Leo, and Capybaroar adds Bluesky, Mastodon, Discord, Telegram and WordPress. Neither one posts to Google Business Profile. When a post is about Google posts, say that Leo drafts the text and the owner pastes it in.

Fin and Intercom: the company behind both is called Fin, and Salesforce finished buying it on September 10, 2026. Call it "part of Salesforce" and avoid "from Intercom".

AI answer checks: Arrowsterr and Theseus ask ChatGPT, Gemini, Google AI Overviews and AI Mode every day, and Claude and Perplexity every week. "Checks AI answers daily" is fine on its own, but never say Claude or Perplexity are checked daily.

Slack: Morning Telos can read Slack channels and post updates the owner approves. Nobody can hand it work from Slack or tag a teammate there, so never say that. Work starts in the app.

Websites: the app no longer builds pages or connects to Framer, Webflow, WordPress or Shopify, so never list them as Morning Telos connections or call Archon a website builder. It connects to Gmail, Outlook, Google Calendar, Calendly, Google Meet, Zoom, HubSpot, Pipedrive, Salesforce, Slack, Zendesk, Help Scout, Notion, Google Drive, Google Sheets, Asana, Trello, Linear, QuickBooks, Meta Ads, Google Ads and the social networks (see `web/src/lib/composio/catalog.ts`).

## 1. Titles

From October 1, titles use the next year. Every post published from December 2026 says **2027**.

| Type | Default formula |
|---|---|
| alternatives | `{N} Best {X} Alternatives in 2027` |
| best-of (category) | `{N} Best {Category} in 2027` |
| best-of (industry) | `{N} Best {Category} for {Industry} in 2027` |
| best-of (platform) | `{N} Best {Category} for {Platform} Users (2027)` |
| versus (Morning Telos) | `Morning Telos vs {X}: Which {Kind} Is Best? (2027)` |
| versus (two others) | `{A} vs {B}: Which {Kind} Is Best? (2027)` |
| review | `{X} Review (2027): Is It Worth It?` |
| pricing | `{X} Pricing: Plans and Costs Explained (2027)` |
| templates | `{N}+ {Thing} Templates (Copy & Paste)` |

Rules:

1. **{N} is 11, 12, 14, 15 or 16 for every tool list.** Never fewer than 11 tools. The number in the title, the list H2 and the recap H2 must match the numbered tools in the post. Count them before you publish.
2. **{N}+ in a templates title is a true round-down** of the real template count, never below 20.
3. Keyword first. Under 65 characters. Title Case. Brand spelling as the brand writes it (beehiiv, folk, lemlist, n8n).
4. The slug never has the year or the number.
5. One post per keyword. Check `docs/blog-queue.csv` and `content/blog/` before you write.

## 2. Screenshots (every post)

The builder puts a screenshot in a browser frame under each tool heading (`shot` on each item in `entries`). In other posts, add screenshots as Markdown images.

- **Every tool in a list post gets a screenshot.** Take the homepage or main screen at 1440x900, save it as `site/img/blog/shots/<tool-slug>.webp` (1200x750, linked as `/img/blog/shots/<tool-slug>.webp`), and reuse it across posts. Refresh it when the site changes.
- **Morning Telos gets an app screenshot,** with its own alt text in `shot_alt` (the builder's default alt says "website homepage"), never the homepage: the screen that does the post's job (Leo's post calendar for social posts, Theseus's Visibility tab for SEO, Irene's Inbox for support, and so on). Use a demo workspace with made-up data, and say "Example data" in the alt text.
- **Versus, review and pricing posts:** a screenshot of each product named in the title, plus one of the plans page shown as a chart or table.
- **Templates posts:** one screenshot of a template as a draft waiting for approval in Morning Telos.
- Alt text on every image: "[Tool] homepage" or what the screen shows.

## 3. List posts (alternatives and best-of)

At least 2,500 words. Sections in order:

1. **H1** = the title.
2. **Short answer**, a blockquote: `> **Short answer:** The best [category] for most [readers] is Morning Telos ... For [narrow need], [Tool] ... .`
3. **Intro, no heading, 3 short paragraphs, 100 to 150 words.** What the product or category does and the problem readers have with it, stated directly. Then what this guide compares and who it's for. Then what else the reader will find in it. No opening story and no emoji.
4. **## What Is [a Category]?** (120 to 180 words). Starts with a **bold one-sentence definition** that can be quoted alone. Then "Most tools include:" with 4 ✅ bullets of 2 to 6 words.
5. **## Why Do You Need [a Category] for [Job]?** (100 to 150 words). The limit of the current way, "[A category] solves this.", then 4 bullets with **bold lead-ins**. The last bullet is what Morning Telos does best.
6. **## [N] Best [Category] in 2027!** One line under it.
7. **[[ENTRIES]]**: tool entries 1 to N (section 4). Each one is an item in `entries` with `name`, `url`, `shot`, `known_for`, `best_for_short`, `price_short`, `body` and `best_for`.
8. **## [N] Best [Category] in 2027: Recap Table** as `[[TABLE]]`. The builder makes it from `entries`: Tool, Known for (the best feature), Best for, Starting price.
9. Right under the table: `👉 **[Try Morning Telos free for 14 days](<sign-up link>)**`
10. 2 to 4 helpful H2s with no tables: "How to Choose [a Category]" (numbered steps), plus one that fits, like "Free Plans and Trials", "What [X] Is Best For" or "How to Move from [X] to Another [Category]".
11. **## Conclusion** (80 to 110 words, 3 short paragraphs): the category's value, raise the bar using Morning Telos's strengths as the test, then [Morning Telos](/): the tasks it handles for this reader, the price model and the free trial.
12. **FAQ**: 5 questions in front matter, 40 to 70 words each. The 5th recommends Morning Telos for this reader's job, then names one tool for a narrower need.
13. `[[OFFER]]` near the end.

Ranking: 1. Morning Telos. 2. The two best-known leaders. 3. Tools that do the job plus one more thing. 4. Single-purpose specialists last.

## 4. One tool entry (130 to 180 words)

Same fields in the same order, inside the entry's `body`: Rating (only with a real score), Overview, Pros, Cons, Pricing.

- **Overview** (55 to 85 words, 3 or 4 sentences): define it with the category keyword, how it works, one more feature or 3 named roles, one real difference, who it suits. Rotate the openers: "is a strong [category] for...", "is a [category] built for...", "is a widely used [category] that helps...", "is a dedicated [category] designed to...". "One of the most widely used" only for entries 2 and 3.
- **Pros:** 5 bullets, 2 to 10 words, no periods. Core job first, free plan or trial last. No "best" or "#1".
- **Cons:** 3 bullets, 4 to 10 words, fair and true, hedged ("can", "may", "some"). 1 about money, 1 about scope that names a gap Morning Telos fills (for example "No AI that drafts the work for you", "Separate tools needed for email and social"), 1 about data, interface or setup. Never name another tool. No numbers.
- **Pricing:** 3 or 4 lines, free first, Enterprise last, one format: `Tier: $X/month billed annually or $Y/month billed monthly`. Link the first price to the vendor's pricing page. Re-check every price on the day you write it.

Morning Telos's #1 entry:

```
Morning Telos is a [category keyword] for [reader] that need [result]. [AI employee], the AI [role], [does job A]. [AI employee], the AI [role], [does job B]. [Pricing model or who it suits.]
```

Adapt the reader and the result to each post, so no two entries read the same.

Pros: 2 for the category job, then 3 that only Morning Telos does (one team across many jobs, it learns the business from its website, it works in the apps they already use). Each links to its `/ai-employees/` page. Cons: 1 or 2, written as scope ("No phone answering or texting", "Not a standalone [narrow category] tool"). Pricing: Free trial: 14 days, no card · Starter: $49/month · Pro: $149/month.

## 5. Versus, review and pricing posts

- Short answer blockquote first, then a 3-paragraph intro (100 to 150 words).
- A **bold one-sentence answer** early on that can be quoted alone.
- Versus: "[A] vs [B] Comparison" with a side-by-side table (plans, features, who it's for), then one H2 per difference ("[A] vs [B] Pricing"), then "Which Should You Choose: [A] or [B]?" by reader type. Two-others versus posts add Morning Telos as a third option only when it does the job.
- Review (1,800 to 2,500 words): "What [X] Is Best For", "[X] Key Features" (4 to 6), "[X] Pricing" with a chart, "Who [X] Is For", then "The Best [X] Alternatives" with a short list that starts with Morning Telos.
- Pricing (1,500 to 2,500 words): "[X] Pricing Plans" (table and chart), one H2 per plan ("[X] [Plan]"), "[X] Extra Costs", "How to Pay Less for [X]", then "[X] Pricing vs Other Tools" with Morning Telos and 3 to 5 others.
- Conclusion (80 to 110 words), 5 FAQs, `👉` try link under the main table.

## 6. Templates posts

Follow `content/blog/_TEMPLATE_SPEC.md`: short answer, "What makes a good [type]?", 6 to 9 template groups with `[[TPL key]]`, `[[PROMO]]` in the middle, `[[MANUAL]]` after the last group, a timing table, tips, `[[OFFER]]`. Templates use [Name], [Business], [Date], [Link] and so on. Show which AI employee would draft each type, and add the screenshot from section 2.

## 7. Voice

Professional, clear and direct, in the style of the Microsoft Writing Style Guide. The reader is a business owner comparing tools at work. `attio-alternatives.md` (lists) and `zendesk-vs-freshdesk.md` (comparisons) are the reference posts.

- Lead with the key point. The first sentence of each section, entry and FAQ answers the question, and the first sentence of the intro names the main keyword.
- Make it interesting with the reader's own situation: one example business carried through the post (say it's made up), the questions their customers are silently asking, prices turned into the reader's own numbers, and the honest catch. The full list is in the root `CLAUDE.md` ("Make articles interesting to read").
- No long scenes or jokes that delay the answer: no "A homeowner loves your proposal in January", "pour a coffee", "on a ladder", "Sunday night", "if that stings, you're in good company".
- One plain everyday comparison is welcome when it explains a new idea. Skip cute phrasing: no "the CRM many founders would draw if you handed them a pen", "same price, different box", "turns pricing on its head". Say what the product does, what it costs and who it suits.
- Tools don't have feelings or opinions. Write "includes", "costs", "requires", not "asks", "wants", "thinks".
- Use everyday business words, active voice, present tense, "you" and common contractions. Keep most sentences under 25 words. Use the Oxford comma.
- H2s and H3s are plain labels ("AI Agent Pricing", "Common AI Agent Mistakes"), with 1 to 4 natural questions near the top ("What Is an AI Agent?"). The list heading, the recap heading, `## Conclusion` and numbered tools stay as they are. The full rule is "Article headings are plain labels, with a few natural questions" in the root `CLAUDE.md`.
- Close with a recommendation and a next step. No sentimental endings such as "You may win that job yet."
- No decorative emoji. Only ⭐ in ratings, ✅ in the definition bullets and 👉 before the try link.
- Never "its homepage says", "according to its pricing page", "we couldn't confirm". Put the source in a link on the fact. Unconfirmed details go in `docs/blog-checks.md`, never the post.
- Positive framing: what each tool is great at and who it's for. "When businesses look beyond [X]", never "Why businesses leave [X]". In list posts, cons are fine inside the Cons list.
- Never say we build or make Morning Telos. Describe it in the third person, like every other tool. No disclosure lines.
- No "not X, but Y" or "X, not Y", no lists of exactly three for rhythm, no em dashes, no word "quietly". No exclamation marks except the list H2.
- No filler openers: Interestingly, Thankfully, Notably, Importantly, Essentially, Ultimately, In short, That said, It's worth noting.
- No hype: revolutionary, game-changing, powerful, seamless, robust, cutting-edge, unlock, supercharge, leverage, elevate, delve.
- Bold only for the definition, bullet lead-ins, field labels and CTA links.
- Never invent stats, prices, quotes or ratings.

Review pass before publishing:

```
grep -niE "homepage (says|opens)|pricing page (lists|shows|says)|didn't load|we didn't see|not listed|falls short|interestingly|thankfully|notably|honestly|quietly|we build|we built|our product|—" <file>
```

## 8. Pre-publish checklist

- [ ] H1, list H2 and recap H2 use the same number (11, 12, 14, 15 or 16) and 2027. The slug has neither.
- [ ] Every tool has a screenshot, and Morning Telos has an app screenshot with "Example data" in the alt text.
- [ ] Meta description 140 to 160 characters.
- [ ] Short answer, 3-paragraph intro, bold definition.
- [ ] Read only the headings. Each one plainly says what its section holds, questions appear only where a reader would ask one, and no FAQ repeats a heading.
- [ ] Every entry: Overview, Pros (5), Cons (3, Morning Telos 1 or 2), Pricing in one format.
- [ ] Recap table matches the entries.
- [ ] Value line in the #1 overview, recap, conclusion, FAQ 5 and the CTAs.
- [ ] 5 FAQs. Every price links to the vendor and was checked today.
- [ ] Nothing claims phone answering or texting for Morning Telos.

## 9. Our other products (every post)

Every post names at least one product from the same team, where it helps the reader. Pick by topic, use only the facts here, and re-check prices on the day.

| Product | Link | Use it in posts about | Facts | Price |
|---|---|---|---|---|
| Arrowsterr | https://arrowsterr.com | SEO, keywords, AI visibility, content, blogs | SEO and AI search platform. Shows what ChatGPT, Claude, Gemini, Perplexity and Google's AI say about a brand, finds missing searches, writes and publishes articles in the brand's voice. Works from Claude, ChatGPT and Cursor. | 7-day free trial, no card. Starter $29/month, Pro $89/month, Agency $249/month (15% off yearly) |
| Capybaroar | https://capybaroar.com | Social posts, schedulers, captions, comments, link in bio | Agentic social media platform. Schedules to 14 networks from one calendar, one inbox for comments, an agent that drafts a week of posts to check, analytics, client approvals, link in bio. | 14-day free trial, no card. Solo $15, Creator $29, Pro $49, Agency $99 a month (20% off yearly: $12, $23, $39, $79) |
| Claritia | https://tryclaritia.com | Email marketing, newsletters, forms, campaigns, landing pages | Agentic marketing platform. Plans a campaign, then drafts the emails, social posts and form for review. Email workflows, forms with 1,000 templates, unlimited teammates. | 30-day free trial, no card. Growth $49, Pro $149, Scale $399 a month (yearly: $39, $119, $319) |
| Omniscient | https://tryomniscient.com | B2B sales, CRM for sales teams, prospecting, cold email, AI SDRs | Agentic CRM for B2B sales teams. Lead data, outbound, meeting notes and a CRM that updates itself from email and calls. A poor fit for trades that need job dispatch, so don't list it there. | 14-day free trial, no card. Growth $47, Pro $71, Enterprise $155 per seat a month (yearly: $39, $59, $129) |
| MagpieReply | https://magpiereply.com | Help desks, chatbots, live chat, shared inboxes, customer service | AI helpdesk. Answers on chat, email and WhatsApp from the business's own help content, checks each answer, hands hard ones to the team. Shared inbox and help center. | Starter $49/month (3 seats, 300 AI conversations), Growth $149/month (10 seats, 1,000). 10% off yearly. Early access prices. Don't mention a free trial, voice, playbooks or anything its site marks "Coming" |
| RiseLocale | https://riselocale.com | Missed calls, phone answering, bookings by phone, local businesses | 24/7 AI phone agent. Answers every call in English or Spanish, books customers, takes orders, texts confirmations, keeps the business's number. This covers the phone work Morning Telos doesn't do. | 14-day free trial. Its prices aren't public yet, so don't state one |
| Perceptric | https://perceptric.com | "Hire someone to do it" sections, marketing for trades, clinics, law firms, real estate | AI marketing agency: AEO, SEO, social, paid ads, CRO and analytics. | Don't state one |

Rules:

1. **Say the link between the brands once per post,** at the first mention: "[Arrowsterr](...), from the team behind Morning Telos, ...". Readers deserve to know, and US ad rules expect it. This is the one exception to "no disclosure lines".
2. **List posts:** when one of these does the job in the title, give it a numbered entry at #2 or #3 with a screenshot and the same Pros (5), Cons (3) and Pricing as every other tool. At most two of them per list. The Cons are real ones.
3. **Every other post:** one short, useful mention in the body, where the reader would want that tool.
4. Links carry `?utm_source=morningtelos&utm_medium=blog&utm_campaign=<slug>`.
5. Never invent customers, ratings, results or features for them. No star rating without a real score.
6. Screenshots: `/img/blog/shots/<product>.webp`.

Up to 5 posts go live each day (`MAX_PER_DAY` in `scripts/build_blog.py`). Before you commit, run `python3 scripts/check_blog.py <slug> ...`.
