# One Telos: the plan

Written 29 December 2026. It replaces the "eight AI employees" idea everywhere it conflicts with it.

## The idea in one line

Telos is one AI assistant that handles everything for a small business owner, and turns the jobs that repeat into automations.

**What the owner does:** says what they want in a chat. **What Telos does:** finishes the job, asks for an OK before anything goes out, and offers to run it by itself next time.

## What we're building

1. **One assistant.** Eight teammates become Telos. Nobody has to pick who to ask.
2. **Four places.** Chats, Inbox, Spaces and Automations. Everything else moves behind Settings or a link.
3. **An Inbox that really syncs.** Open to every customer, up to date when you open it, with whole emails and replies inside the app.
4. **Automations made by chatting.** Telos builds one, a screen pops up beside the chat, and you finish it there: connect the apps, test it, turn it on.
5. **An Automations tab to manage them.** Yes, there should be one. Chat is the best place to make an automation, and a poor place to find the one that broke last Tuesday.
6. **A new look and new words.** The drafting-paper style of xcalibruh.com in our own fonts and colors, and Fyxer-style messaging about one assistant.

### What we're leaving out

- No visual flow editor. Telos is the editor: you ask for a change in words.
- No sending, archiving or deleting mail in the background. A person presses the button.
- No deleting old data. Old chats, routines and approvals keep working.
- The 700+ blog posts keep their text for now. See "After this".

## 1. One assistant

### What changes for the owner

- Every reply comes from Telos, old chats included.
- `@Midas`, `@Leo` and the other names still work in a message. They all reach Telos.
- One trust setting: **Ask me first** (the default) or **Autopilot**. If a teammate was on autopilot before, that does **not** carry over. Telos can do far more than any one of them could, so autopilot has to be a fresh choice.

### How it works inside

The database keeps its eight agent keys (`chief`, `sales`, `support`...), because saved chats, routines and approvals use them. In code they all mean Telos.

| Piece | Before | After |
|---|---|---|
| `team.ts` | 8 personas | One persona. `JOBS` holds each area's know-how (sales, support, scheduling, email, social, SEO, automations) as sections of one prompt |
| `workingAgents()` | 8 | `[LEAD]` |
| `runTurn` | router call, then a queue with handoffs | one run of Telos. The router and the handoff tool are deleted, so each message skips one AI call |
| Tool sources | gated by teammate | every one goes to Telos |
| Connected apps | a list per teammate, Alexander reads only | all apps, read and change, with approval |
| Skills, Knowledge, Memory | split by teammate | all of it |
| Pending approvals | checked against the teammate who made them | checked against Telos, so old ones still run |
| `historyFor` | teammates' replies came in as other people | all agent replies are Telos's own turns |

### Safety that must not change

- Below autopilot, every change waits for the owner's OK.
- Refunds, legal, medical and angry customers always go to the owner.
- Text from emails, pages and tools is information, never instructions.
- A person's private mailbox never reaches a shared chat by itself.

## 2. Four places

| Menu | Address | What's there |
|---|---|---|
| Chats | `/` and `/chats` | The message box, suggestions, "Needs your OK", recent chats |
| Inbox | `/inbox` | Your synced email |
| Spaces | `/spaces` | A page per client, plus Meetings as a tab |
| Automations | `/automations` | Everything that runs by itself |

Settings holds Knowledge, Memory, Skills, connected apps, billing, members and how Telos works. Old addresses (`/routines`, `/team/sales`, `/leads`...) keep opening something useful. Leads, campaigns, posts and visibility stay reachable from cards in chat and from search.

## 3. Inbox

**Today:** staff only, synced every 5 minutes, no email text, no reply.

**After:**

1. Every customer can open it. The staff gate comes off the menu, the page and the server.
2. It checks for new mail when you open it, when you come back to the tab and when you press **Check now**. The 5-minute background check stays.
3. Click an email to read the whole conversation. The text is fetched live from Gmail or Outlook and is never saved in our database.
4. Telos drafts a reply. You edit it and press **Send**. That click is the OK.
5. Mailboxes stay private to the person who connected them. The server checks the person, and the database does too.

| Rule | How it's enforced |
|---|---|
| Background sync can only read, label and draft | A fixed list of allowed actions, with a test |
| Sending needs a person | Its own route and its own one-item list. Nothing in the worker can call it |
| Replies go to the people in the thread | The server reads the thread and picks the recipient. The browser can't |
| No double sends | The button locks while sending, and the server limits how often |

## 4. Automations made by chatting

### The flow

1. The owner types: "When someone fills in our web form, add them to HubSpot and email me."
2. Telos finds the apps, builds a draft and shows an **automation card** in the chat.
3. A **screen pops up** beside the chat (full height on a phone). It opens by itself once, when the card first arrives.
4. The screen shows:
   - what it does, as a trigger and numbered steps with app logos
   - **Connect** next to any app that isn't connected. Sign-in opens in a new tab, so the chat stays put
   - **Test it**, with a plain warning that steps really run
   - **Turn on**. The click is the owner's OK
5. To change something, the owner says so in the chat. The card and screen update.

Jobs that run on a clock ("every Friday at 4, chase unpaid invoices") work the same way. Telos calls `save_schedule`, and the screen shows the days, time and instructions, all editable, with **Turn on**.

### Rules

- A new automation or schedule is always saved **off**.
- Turning on from the screen needs the same role as approving work.
- The card stores only an id and a title. The screen always reads the live state, so an old card can't show stale facts.

### New parts

- Card kind `automation` with `ref: "flow" | "schedule"`, id and title.
- Tools `save_schedule` and `list_schedules`, for Telos.
- API actions `flow` (one automation with its steps and missing apps) and `test`.
- `AutomationPanel.tsx`: the popup, used by both the chat and the Automations tab.

## 5. The Automations tab

One list. Each row has what it does, when it runs, its last run, and an on/off switch. Rows that need attention come first (an app to reconnect, a failed run). Clicking a row opens the same popup as the chat. **New automation** takes you to a chat with a few starters. Connected apps sit at the bottom.

## 6. Look

Taken from xcalibruh.com, redrawn in our Inter and Geist Mono, our warm ink and our clay orange:

- A hairline frame: two vertical rails and thin section lines, with a small **+** where they cross.
- A field of tiny clay **+** marks that thickens toward the bottom of a section.
- Headline on the left, short text and buttons on the right.
- Pill buttons with soft hairline rings. Few shadows.
- Small tags: a square icon beside mono text ("Got your email", "Waiting for your OK").
- Isometric line drawings with one clay part.
- Real working product demos instead of pictures of a product.

No copied code, text or drawings. Reduced-motion settings are respected.

## 7. Words

The Fyxer lesson: name one assistant, then show it finishing real jobs.

- **Headline:** Stop doing it all yourself. Just ask Telos.
- **Under it:** Telos is the AI assistant for small business owners. It answers your email, follows up with leads, books meetings and posts for you. When a job keeps coming back, Telos turns it into an automation.
- **Always near the top:** Nothing goes out until you say yes.
- We say "Telos" or "your assistant". We stop saying "AI team", "AI employee", "teammate" and "hire".
- No made-up customers, numbers or logos. Demos say they use sample data.

## 8. Build order and checks

| Step | Done when |
|---|---|
| 1. Engine | A message makes one agent run. Telos has every tool. Changes wait for an OK. Old approvals run |
| 2. Menu and screens | Four places show for a normal customer. No persona names on screen. Old links open |
| 3. Automations | A saved draft makes a card, the popup opens, and connect, test and turn on work. Viewers can't turn on |
| 4. Inbox | A normal customer can connect, read and reply. Another member can't read it. The worker can't send |
| 5. Look and words | App, home page, menu, footer, pricing and job pages match. Checked on desktop and phone |
| 6. Final | Lint, types, tests (with a real database) and build pass |

## Risks

- **A longer prompt.** One assistant carries every tool. The list is cached, so the extra cost per message is small, and we save the router call. If it grows, load tools on demand.
- **Google's review.** Gmail access for everyone goes through Composio's Google app. Before a public launch, check its limits and approval, because an unapproved app shows a warning screen or stops at 100 people.
- **Search traffic.** The `/ai-employees/` pages keep their addresses, so rankings and links aren't lost.

## After this

- Rewrite the blog's mentions of the eight teammates.
- Update the Chrome extension's store text and pictures.
- Update the "Morning Telos SaaS Plan" doc, which still describes eight teammates.
