---
title: "How to Automate Tasks With AI"
description: "Follow one everyday task from a first chat message to a running automation. See the exact wording to use, how to test it safely and how to keep it working."
category: how-to-automate
date: 2027-03-01
cover: "Automate tasks with AI"
image: /img/blog/how-to-automate-tasks-with-ai.webp
image_alt: "Automate tasks with AI, over a pixel sunrise"
team: [archon, midas]
offer:
  kicker: "Morning Telos"
  title: "Turn a sentence into an automation"
  text: "Tell Telos what should happen and when. It builds the steps, runs a test with you and waits for you to turn it on."
  points:
    - "Built from a chat, in your own words"
    - "Works with 2,450+ apps"
    - "Off until you switch it on"
    - "Tells you which step needs attention"
  cta: "Start your free trial"
faqs:
  - q: "What tasks can AI automate?"
    a: "AI is good at tasks that involve reading, sorting, writing and moving information between apps. Think of adding form entries to a CRM, drafting replies, summarizing calls, chasing late invoices and preparing a weekly report. It's a poor fit for tasks that need a physical presence, a promise only you can make, or facts that aren't written down anywhere."
  - q: "How do I automate a task without coding?"
    a: "Write the task as a sentence that starts with \"when\", such as \"when someone fills in our form, add them to our CRM and email me.\" Many tools can build the steps from that. You sign in to each app once, run a test with a made-up entry, then switch it on after you've checked the result."
  - q: "What's the difference between a schedule and a trigger?"
    a: "A schedule runs at a set time, such as every Friday at 4 p.m. A trigger runs when something happens, such as a new form entry or a paid invoice. Use a schedule for summaries and checks, where the timing matters most. Use a trigger when a customer is waiting and minutes count."
  - q: "What happens when an automation breaks?"
    a: "Usually one step fails, often because an app has been signed out or a field has been renamed, and nothing after it runs. Good tools show you which step failed and when. Look at the list of recent runs, fix that step, then add by hand anything that was missed while it was down."
  - q: "Which AI tool can build automations from plain English?"
    a: "Morning Telos can. You describe the job in a chat, Telos builds and tests it, and you turn it on when you're happy. The same assistant drafts your emails and reports, so you aren't learning a separate tool. If you need fine control over long, branching workflows, a dedicated builder such as Make or n8n gives you more room."
---

> **Short answer:** To automate a task with AI, do it once in a chat, correct the result until it's right, then save those instructions with a trigger or a schedule. Test it with a made-up example, switch it on, and check the first week of runs. Most simple tasks need two or three connected steps.

The easiest way to automate tasks with AI is to stop thinking about automation at first. Start by getting one task done well, by hand, in a chat. Once the result is good, turning it into something that runs by itself is a small extra step.

This guide follows a single task all the way through. You'll see each message as it would be typed, the mistake that turns up in testing and the fix, so you can copy the path for a task of your own.

The task belongs to a made-up catering company with seven staff. They feed offices and weddings, and they get about 25 inquiries a week through a form on their website.

## What Does It Mean to Automate a Task With AI?

**Automating a task with AI means giving software a clear instruction, a signal to begin and access to the right apps, so the task gets done each time without someone starting it.**

Every automation has the same three parts, whichever tool you use:

- **A start.** Something happens (a form arrives) or a time comes round (Friday at 4 p.m.).
- **Steps.** What to do, in order, and in which app.
- **An end.** Where the result goes, and who sees it.

It's a lot like a recipe card. A good cook can work from memory, but the card lets someone else make the same dish on a busy night.

## The Task We're Automating

Here's how the caterers handle an inquiry today. Someone opens the form response, copies the name and email into HubSpot, then forwards the details to the owner. It takes around four minutes. At 25 a week, that's 100 minutes, and it goes wrong on Saturdays when everyone's in the kitchen.

The four minutes aren't the real problem. A bride writes on Saturday at 10 a.m. and also writes to two other caterers. By Monday, one of them has already called her.

## Step 1: Do the Task Once in a Chat

Paste in a real example with the personal details changed, and ask for the result you want. The owner's first message looks like this:

> Here's a new catering inquiry. Summarize it for me in three lines: who it is, what they need and by when. Tell me what's missing.

The answer comes back with the date, the guest count and a note that the person never mentioned a budget. That's helpful. It also shows the owner something she hadn't put into words: she always checks the date first, because a clash means a quick "sorry, we're full."

This step is worth the ten minutes. You find out what you care about before anything runs by itself.

## Step 2: Correct It Until You'd Send It

Talk to the AI the way you'd talk to a new colleague, and say why. Reasons help it handle the next case too.

> Put the event date first, because I need to see clashes right away. If there are more than 100 guests, write LARGE at the top. Never guess a budget. If it's missing, say so.

Try two or three more examples, and make one of them awkward. The caterers used an inquiry that said "about 40, maybe 60, for my mum's 70th, not sure when." If the summary handles that sensibly, you're in good shape.

## Step 3: Write the Instruction in One Sentence

Now squeeze the job into a sentence that begins with "when". It forces you to name the start, the steps and the end.

> When someone fills in our catering form, add them to HubSpot as a contact and email me a summary with the event date first.

If your sentence needs three "ands" and a "but only if", split it into two automations. Short ones are easier to test, and when something breaks you'll know where to look.

## Step 4: Connect the Apps and Build It

The automation needs permission to use each app it touches. Here that's the form, HubSpot and the owner's email. Signing in takes a minute for each, and it's good practice to connect only what this job needs.

In [Morning Telos](/ai-employees/ai-automation-builder/), the sentence above is the build. Telos works out the steps and shows them in order beside the chat, and it stays switched off.

![A Morning Telos automation that adds a form entry to HubSpot and then emails the owner, still switched off (example data)](/img/blog/shots/app-automation.webp)

Other tools get you to the same place in their own way. Zapier and Make let you pick each step from a menu, which takes longer and gives you finer control. Our comparison of [Zapier vs Make](/blog/zapier-vs-make/) can help if you like that approach.

## Step 5: Test It With a Made-Up Entry

Fill in your own form as a pretend customer, then follow the result through each app. Use a name you'll recognize later, such as "Test Testerson", so it's easy to delete.

At our catering company, the test turns up a small surprise. The contact lands in HubSpot, the email arrives, and the event date says "03/04". Is that March 4 or April 3? Nobody noticed until now because a person always read the rest of the message.

The fix is one more line:

> Write the date in full, like "Thursday, March 4". If you can't tell which it is, say so.

Then test again. Nearly every first automation needs a correction like this, so please don't take it as a sign you've done something wrong.

## Step 6: Turn It On and Watch the First Week

Switch it on and look at every run for a week. You're checking a few things: did it run when it should have, did the details land in the right place, and did anything come through twice?

There's one habit that saves a lot of worry. On the first Monday, count the entries in the form and count the new contacts in the CRM. If both say 25, nothing slipped through.

Keep in mind that once an automation is on, its steps run by themselves. That's why the test matters, and why it's sensible to begin with steps that stay inside your company. Adding a contact and emailing yourself can't embarrass you in front of a customer.

## Step 7: Add the Next Piece

When the first version has behaved for a week or two, extend it. The caterers want the bride to hear back on Saturday as well, so they add a reply. Since this one goes to a customer, they keep a person in the middle:

> For each new inquiry, draft a reply that thanks them, confirms the date and guest count they gave us, and asks for whatever is missing. Show it to me before it goes.

The owner now approves replies from her phone between trays of canapés. The bride hears back in minutes, and a person has still read every word. If you're wondering how long to keep that check in place, [how approvals work](/blog/human-in-the-loop-ai/) has a simple way to decide.

## Prompts You Can Copy for Other Tasks

Swap in your own apps and details. Each one names its start, its steps and its end.

| Task | What to type |
|---|---|
| Weekly sales note | "Every Friday at 4 p.m., add up this week's paid invoices in QuickBooks and post the total in our team channel in Slack." |
| Late invoices | "Every Tuesday morning, find invoices more than 7 days late and draft a friendly reminder for each one. Let me check them first." |
| Big deal alert | "When a deal over $5,000 is added to our CRM, tell the sales channel who it is and who owns it." |
| Receipts | "When an email with a receipt arrives, add the store, date and amount to our expenses sheet." |
| Meeting prep | "Each weekday at 7 a.m., list today's meetings with one line on who I'm meeting and what we last discussed." |

You'll find more in our list of [workflow automation examples](/blog/workflow-automation-examples/).

## When a Dedicated Tool Fits Better

Some jobs are big enough to deserve their own software. If the caterers wanted to send a monthly menu to 3,000 past customers, with a sign-up form and a series of welcome emails, they'd be looking at email marketing. [Claritia](https://tryclaritia.com?utm_source=morningtelos&utm_medium=blog&utm_campaign=how-to-automate-tasks-with-ai) is an agentic marketing platform that plans a campaign and drafts the emails and form for you to review, with a small free plan and paid plans from $59 a month ($47 if you pay yearly). For a single form that feeds a CRM, it would be more than you need.

## Common Problems and Quick Fixes

- **It stopped running.** An app has probably been signed out. Reconnect it, then add anything that was missed.
- **It ran twice.** Two automations may share the same start. Turn one off and see.
- **The wording is off.** Add an example of a good result to the instruction, because an example teaches tone faster than a description.
- **It works, and nobody reads the result.** Send it somewhere people already look, or let it go. An unread report isn't saving time.

[[OFFER]]

## Conclusion

Automating a task with AI is a short path: do it once in a chat, correct it, put it in a sentence, test it and turn it on. The care goes into the middle, where you find the odd date format or the detail only you knew about.

Pick a task that took you less than five minutes today and will come back tomorrow. Then [open Morning Telos on a free 14-day trial](https://chat.morningtelos.com/#signup?utm_source=article&utm_medium=how-to-automate-tasks-with-ai), type your "when" sentence and see what it builds. Not sure which task to pick? [Where to start with AI automation](/blog/ai-automation-for-small-business/) has a scoring table for that.

Give it a week, and you may forget you ever did that one by hand.
