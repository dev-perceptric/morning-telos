# Morning Telos

Morning Telos sells an AI team to small businesses. Each customer gets a workspace with AI employees (Alexander, Midas, Irene, Cleo, Cyrus, Leo, Theseus and Archon; see `web/src/lib/team.ts`) they chat with, tag with @, and approve work from.

**The plan is the source of truth:** the "Morning Telos SaaS Plan" doc (https://claude.ai/artifact/5BnjVisY2z2vwxrCEYfyNm). Read it before planning or building. Work only on the current phase. If an issue conflicts with the plan, the plan wins: comment on the issue and label it `agent-blocked`.

## Layout

- `web/`: **the app**, live at chat.morningtelos.com. Next 16, React 19, Tailwind 4, TypeScript, Supabase (`db.morningtelos.com`), Stripe, Resend, Sentry, PostHog. One client app at `src/app/[[...slug]]`.
  - `web/supabase/`: `schema.sql` plus numbered migrations (`001_*.sql`, `002_*.sql`, ...). Every customer table has `workspace_id` and RLS through `has_role(workspace_id, '<role>')`. Server-only tables have RLS on and no policies.
  - `web/tests/*.test.ts`: `node --test`.
- `app/`: **the old app**, replaced by `web/` at launch. It still runs on the server with its own data but has no public address. Plain Node. Don't change it.
- `site/`: the marketing site (static HTML), built by `scripts/` from `content/`.
- `docker-compose.yml`: production for the old app and the site, on the OVH server. Every merge to `main` deploys on its own (`.github/workflows/build-images.yml` runs `deploy/deploy-web.sh` over SSH), and the run fails if chat.morningtelos.com or morningtelos.com doesn't show the new commit. `scripts/deploy.sh` starts the same deploy by hand.

## Copy before you write

The plan's "What we copy from Arrowsterr and Omniscient" table says where each piece comes from. Read the source first and lift it, then trim what Morning Telos doesn't need.

```bash
GIT_LFS_SKIP_SMUDGE=1 git clone --depth 1 https://github.com/perceptric/arrowsterr /home/user/perceptric/arrowsterr
```

Omniscient (`perceptric/omniscient`) is private: attach it with the `add_repo` tool (read access) before cloning. Match their file layout, lint config, CI and naming so the three products stay alike.

## Checks (run before every commit)

```bash
cd web && npm ci && npm run lint && npm run typecheck && npm test && npm run build
cd app && npm ci && npm run verify   # only if you touched app/
```

`web/tests/rls.test.ts` loads `web/supabase/*.sql` into a throwaway database (through `TEST_DATABASE_URL`, default `postgres://mt:mt@localhost:5432/mt`) with a test-only Supabase stand-in (`web/tests/sql/supabase-shim.sql`), then signs in as different users to check RLS. The `mt` role must be a superuser so it can create the API roles. It skips if no database answers, so start Postgres first.

Add tests for every pure function, route handler and SQL policy you write. New tables get an RLS test in `rls.test.ts`. CI runs the same checks on every pull request.

## Rules

- Never read, print or use `DATABASE_URL` or any other real credential from the environment. Tests use `TEST_DATABASE_URL` or mocks only. Never call real Stripe, Supabase, Resend or Anthropic from tests.
- Never commit keys. Keys live in the server's environment. Add each new one to `web/.env.example` with an empty value and a comment saying where it comes from.
- One customer must never see another's data: RLS on every table, and server code checks the workspace too.
- Agent tools that change something outside the app go through approvals. No send, publish or delete without the owner's OK, unless the agent's trust level is autopilot.
- User-facing text: plain English, 9th grade level, a warm tone, no em dashes. Keep UI labels short, and mix sentence lengths in longer text.
- If you'd write a comment telling the next agent "don't do X", write a lint rule or a test that fails on X instead.
- Do not write new markdown files (notes, plans, summaries) unless the issue asks for one.
- Do not edit `docker-compose.yml`, `scripts/deploy.sh` or anything under `.github/` unless the issue is about deploys or CI.

## How agents work here

Issues labeled `agent-ready` are the queue. Each issue has a phase label (`phase-1`, ...) and a "Done when" list.

- **Builder:** one issue per branch `agent/<n>-<short-name>`. Open a PR into `main` that says `Closes #<n>`, what changed and how you tested it. Swap the label to `agent-done`. Never merge, never push to `main`.
- **Blocked:** if an issue needs a key, a human decision or another unmerged issue, comment saying exactly what's needed, swap the label to `agent-blocked`, and move on.
- **Review fixes:** a PR with review comments from the reviewer agent or a human gets fixed on its own branch before you start new issues.
- Repeated mistakes become a lint rule, a test, or a line in this file.

## Warm voice for everything people read

This covers articles, blog posts, landing pages, docs, help text, emails, social posts, release notes and any other prose for readers. Buttons, labels and short UI text keep this file's copy rules, and they stay kind and respectful too.

- Write like a friendly expert helping a smart beginner. Readers should feel welcome, respected and helped, and never lectured or rushed.
- Speak to the reader as "you" and use contractions (you're, it's, don't). Use plain 9th grade words, and explain any term a beginner might not know the first time it shows up.
- Mix short and longer sentences, so the writing flows and explains why. Where another rule here asks for short sentences, mix lengths in prose instead.
- Give every tip a reason in the same or next sentence: "Put easy questions first, so people build momentum before the harder ones." Never write two or more bare commands in a row.
- Offer advice gently with "try", "it helps to", "a good rule is" or "you'll usually want". Keep firm wording for steps that truly must happen.
- Keep linking words such as "so", "that way", "for example" and "here's why". Cut stiff ones such as "Furthermore" and "Moreover".
- Keep honest hedges ("usually", "often", "in most cases") when they're true.
- Say kindly when a step is tricky or slow, and describe mistakes with care ("It's easy to...", "A common slip is..."). Never scold, mock or talk down to the reader.
- Be fair to other companies and say what they do well.
- Open with what the reader will gain. End with one helpful next step and a friendly closing line.
- Avoid "not X, Y" and "X, not Y" patterns, groups of three used for rhythm, the word "quietly", hype words (delve, unlock, leverage, seamless, robust, game-changer, supercharge), chatbot lines ("Great question", "Let's dive in"), sarcasm, "obviously", "simply", ALL CAPS and stacked exclamation points.
- The style skills in `.claude/skills/` (microsoft-style, orwells-rules, gov-uk-style, business-writing and the rest) are tools for this voice. Where one disagrees with this file, this file wins: no em dashes, teammates speak as "I" in emails and chat, and the Oxford comma is optional.
- Before you finish, reread the piece as a new reader would. Rewrite any line that sounds cold, bossy or scolding, and check that every fact, number, link and heading is still there.

## Article headings are plain labels, with a few natural questions

This covers every H2 and H3 in articles: blog posts, guides, comparisons, alternatives, reviews, pricing posts, free-tool guides and help articles. Landing pages, product pages and UI text keep their own rules. Clio's and Zapier's articles both work this way.

- Use a question only where a reader would naturally ask one: What is X? Why is X important? How does X work? Is X worth it? How much does X cost? Which should you choose? That's usually 1 to 4 in an article, mostly near the top.
- Name everything else plainly: "Lead capture best practices", "Common lead capture mistakes", "Types of lead capture", "The 8 best Typeform alternatives in 2026", "When to stay with Mailchimp".
- In comparisons, name the topic: "Semrush vs Ahrefs keyword research", "Semrush vs Ahrefs pricing". In reviews and pricing posts, name the part or the plan: "Ahrefs Lite plan ($129 a month)".
- Under a "how to" or "mistakes" section, let each H3 say the advice or the mistake itself: "Fix links that point to dead pages", "Treating estimates as exact".
- Put the article's keyword, or a close form of it, in a few main headings, where it reads naturally. Repeating it is fine.
- Plain is right. Never reword a heading to sound fresh or clever, and never write about searchers or the article itself ("Why people look for...", "How we chose...").
- Answer or explain the heading in the first sentence or two under it. If the section covers something else, change the heading. Under a label, don't open with "Yes" or "No", because nobody asked a question.
- FAQ entries are always questions, and none of them repeats a heading.

| Don't write | Write |
|---|---|
| What are the best practices for lead capture? | Lead capture best practices |
| What are common robots.txt mistakes? | Common robots.txt mistakes |
| Semrush vs Ahrefs: which is better for keyword research? | Semrush vs Ahrefs keyword research |
| How people look for a lawyer | Keyword research for law firms |
| Summary: best GEO tools | The best GEO tools |
| How we chose the best GEO tools | What makes the best GEO tool? |

Numbered points ("1. Keep the form short"), step names ("Step 2: ...") and "How to ..." headings are fine. Keep the site's usual capitalization. This rule wins over any skill or guide that asks for all-question, benefit-led or clever article headings.

In this repo, keep the list heading ("## 12 Best X in 2027!"), the recap heading and `## Conclusion` too, because `scripts/check_blog.py` looks for them.

## Make articles interesting to read

Headings stay plain (see the rule above). The interest goes in the text under them. These habits come from studying a law firm SEO guide by Clio, a legal software company, that explains a dry topic well. We borrow its methods and never its sentences.

- **Open with the reader's goal and what's at stake.** Say what they want and what happens without it, then list what they'll be able to do by the end ("By the end of this guide, you'll know how to...").
- **Answer first, then add the interesting part.** Start each section with a straight answer, then give the catch, the reason or the exception.
- **Follow one example the whole way.** Pick one realistic reader, such as a three-lawyer family firm in Tucson, and bring them back in most sections. Say it's made up the first time.
- **Get inside someone's head.** Write out the questions their customer is silently asking, in that person's own words: "Can I afford this? Will they call me back?"
- **Compare new ideas to everyday things.** One short comparison per hard idea is plenty: "A backlink works a bit like a referral from another lawyer."
- **Ask the reader's next question for them.** A line like "So how do you pick the first page?" carries people from one section to the next. Use it a few times per article.
- **Put numbers in the reader's world.** "$30,000 a year" becomes real as "six extra clients at $5,000 each". Name the source of every outside number.
- **Show the thing.** Give a real title tag, a message to copy or a before and after. If a paragraph has only advice in it, add an example.
- **Drop tips where they're needed.** A short "Tip:" with one useful detail beats a list of tips at the end.
- **Say the honest part.** Tell people what's slow, what may not work and when they don't need this at all. It's often the line they remember.
- **Offer the fork in the road.** Say who can do it alone, who should get help, and which warning signs to look for when hiring.
- **Keep paragraphs to one to three sentences,** and let an aside in brackets sound like a person now and then.

Interest never comes from made-up facts, quotes, clients or results. It also doesn't need hype, worn phrases ("a marathon, not a sprint"), jokes about people or a long story before the answer.

| Flat | Interesting |
|---|---|
| Reviews are important for local rankings. | Two firms sit side by side on the map. One has 4 reviews and the other has 60. Which one would you call first? |
| SEO takes several months. | Plan for several months. That's hard when the bill arrives every month, so agree now on what you'll check at day 30, 60 and 90. |
| Practice area pages should be detailed. | Someone facing a custody hearing wants to know what happens next. Tell them, in order, and your page has already helped. |

Before you finish, read the first two sentences of every section. If a reader could guess them without opening the article, add an example, a number or the honest catch.

### List posts and reviews

These come from studying Zapier's list of IT automation software. A brand's own list-post rules win where they differ.

- **Have a point of view.** Say who would love this tool, who would get annoyed with it, and what surprised you. A page of features leaves the reader to work that out alone.
- **Only claim what really happened.** Write "we tested" when someone on the team used it. Otherwise say how you looked: help docs, demo videos, plan pages, user reviews. Zapier's writer admits which way it was, and it makes the rest easier to trust.
- **Open every entry differently.** Start with a first impression, a moment the reader knows, an everyday comparison or the one thing that sets it apart. Then read all the first sentences in a row. If they all say "X is a tool that...", rewrite them.
- **Show one job from start to finish.** Follow one request, order or prompt through the tool, so people can picture using it.
- **Give every drawback a consequence.** "Slack alerts start on Pro" becomes "Slack alerts start on Pro, so on Starter someone has to remember to log in."
- **Compare the entries with each other by name.** "It costs more than Otterly.ai, and you get unlimited seats for it" helps more than two separate descriptions.
- **Say early where our own product stops.** Name the job it doesn't do before you list the ones it does.
- **Explain each thing you judged by the headache it prevents.** "Ease of use" means little until you say what happens when a team gives up on a new tool.
- **Keep the parts the same and the prose different.** Every entry gets a picture, short pros and cons, a few short paragraphs and the price. The order never changes, so people can skim, and the writing does.
- **Go easy on jokes.** One light comparison every few entries is plenty, and it should explain something.

## How to code (Karpathy rules)

These four rules come from Andrej Karpathy's notes on where AI coding agents go wrong. They apply to every code change in this repo. When another rule in this file is more specific, follow that one.

### 1. Think before coding
- Read the code you're about to change, and the code that calls it, before you edit anything.
- If a request could mean more than one thing, say what you're assuming. If a wrong guess would be costly, ask first.
- If you see a simpler way to reach the goal, say so before you build the harder one.

### 2. Simplicity first
- Write the least code that solves the problem. Skip options, layers and "just in case" code that nobody asked for.
- If 200 lines could be 50, rewrite it, so the next person has less to read.

### 3. Surgical changes
- Touch only what the task needs. Don't reformat or rename nearby code, so the diff stays easy to review.
- Match the style the file already uses.
- Remove only the dead code your own change created. Mention other dead code in your summary instead of deleting it.

### 4. Goal-driven execution
- Turn each task into a check you can run. For a bug, write a test that fails first, then make it pass.
- For work with several steps, write a short plan with a check for each step.
- Before you say you're done, run the checks and report what passed and what didn't.
