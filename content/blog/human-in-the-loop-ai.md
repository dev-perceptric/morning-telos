---
title: "Human-in-the-Loop AI: How Approvals Work"
description: "Human-in-the-loop AI asks a person before it acts. Learn how approvals work, when to use Ask me first or Autopilot, and how to review quickly without missing errors."
category: how-to-automate
date: 2027-03-29
cover: "Human-in-the-loop AI"
image: /img/blog/human-in-the-loop-ai.webp
image_alt: "Human-in-the-loop AI, over a pixel sunrise"
team: [alexander, leo]
offer:
  kicker: "Morning Telos"
  title: "You approve what goes out"
  text: "Telos drafts emails, posts and updates, then shows you each one. Send it, edit it or skip it, and loosen the checks when you're ready."
  points:
    - "Approvals are on from the start"
    - "Refunds and delicate cases come to a person"
    - "Edit any draft before it goes"
    - "Free for 14 days, with no card"
  cta: "Start your free trial"
faqs:
  - q: "What's the difference between human in the loop and human on the loop?"
    a: "In the loop means the AI stops and waits for a person before it acts. On the loop means it acts by itself while a person watches and can step in. The first suits anything that's hard to undo. The second suits frequent, low-risk work where waiting for approval would cost more than the odd small mistake."
  - q: "Does human-in-the-loop AI still save time?"
    a: "Yes, as long as checking is quicker than doing. Reading a good draft takes a fraction of the time it takes to write one. If your team rewrites most of what they review, the saving disappears, and that's a sign the AI needs better examples or information. Fix that before you think about removing the check."
  - q: "Is human oversight of AI required by law?"
    a: "In some places and for some uses. The EU's AI Act requires that high-risk systems, such as certain tools used in hiring or lending, can be overseen by people. Everyday tasks like drafting an email usually fall outside that group. Rules change and vary by country, so ask a lawyer if AI affects decisions about people."
  - q: "Who should approve AI's work in a small team?"
    a: "The person who'd deal with the consequences. The bookkeeper should approve invoice reminders, and whoever looks after a client should approve messages to them. Try not to send everything to the owner, because approvals pile up on one busy person and the work ends up waiting longer than it did before."
  - q: "Which AI assistant has good approval controls?"
    a: "Morning Telos is a good choice for small teams because emails, posts and other changes wait for approval by default, and you can switch to Autopilot later. It covers many jobs at $59 a month. If you mainly need clients to approve social posts, Capybaroar has approvals built for that on its Pro plan."
sources:
  - title: "Bias in the Loop: How Humans Evaluate AI-Generated Suggestions (2025)"
    url: "https://arxiv.org/abs/2509.08514"
  - title: "NIST AI Risk Management Framework, Appendix C: AI Risk Management and Human-AI Interaction"
    url: "https://airc.nist.gov/airmf-resources/airmf/appendices/app-c-ai-risk-management-and-human-ai-interaction/"
  - title: "EU AI Act, Article 14: Human Oversight"
    url: "https://artificialintelligenceact.eu/article/14/"
---

> **Short answer:** Human-in-the-loop AI prepares the work, then waits for a person to approve, edit or reject it before anything happens. Use approvals for messages to customers, money and anything hard to undo. Let AI act by itself only on low-risk tasks it has already done well many times.

Human-in-the-loop AI lets you hand over the work and keep the final say. The AI does the slow part, such as finding the facts and writing the draft, and you make the decision.

It sounds simple, and there's a catch. People get used to pressing "approve", so a badly planned check can feel safe while catching very little. This guide covers how approvals work, when to loosen them and how to review in a way that finds the mistakes.

We'll use a made-up travel agency with four advisers who plan honeymoons and family trips. When they get a date wrong, somebody spends their anniversary at the airport.

## What Is Human-in-the-Loop AI?

**Human-in-the-loop AI is a way of using AI where a person reviews, corrects or approves its work at set points before the result is used.**

You already know the pattern from everyday life. A junior adviser writes the itinerary, a senior one reads it, and only then does the client see it. The junior still saves the senior most of the work.

The term also has a technical meaning. In machine learning, people label examples and correct answers to help train a model. Here we're talking about the business version, where the human signs off on real tasks.

## How Do AI Approvals Work?

An approval is a pause between "ready" and "done". Here's one from start to finish at the travel agency:

1. **Something starts it.** A client's final payment is due in a week.
2. **The AI gathers the facts.** It checks the booking, the amount and what was said last time.
3. **It drafts the action.** "Hi Marco, the balance for your Lisbon trip is due on Friday the 9th."
4. **It waits.** The draft appears with the choice to approve, edit or skip.
5. **A person decides.** The adviser remembers Marco paid by phone yesterday, so she skips it.
6. **The result is recorded.** Everyone can see what was sent and what wasn't.

Step 5 is why the pause exists. The payment hadn't reached the system yet, and only a person knew.

Here's what that looks like in Morning Telos, with a visit reminder ready to approve or skip:

![Telos in Morning Telos showing tomorrow's visits and a drafted reminder with Approve and send and Skip buttons (example data)](/img/blog/shots/app-visit-reminders.webp)

## Three Levels of Human Control

Approval isn't the only setting. It helps to think of three levels and choose one for each kind of task.

| Level | What happens | Travel agency example |
|---|---|---|
| Person decides, AI helps | AI offers facts or options | Choosing a hotel for a nervous flyer |
| AI prepares, person approves | Nothing happens without a yes | Emailing a new itinerary |
| AI acts, person reviews later | It's done, and you can look back | Adding a new inquiry to the CRM |

The US standards agency NIST makes the same point in its [AI risk guidance](https://airc.nist.gov/airmf-resources/airmf/appendices/app-c-ai-risk-management-and-human-ai-interaction/): setups can run from fully manual to fully autonomous, some systems need human oversight and others may not. The work is in deciding which is which.

## Ask Me First or Autopilot

[Morning Telos](/) is an AI assistant for your whole company, and it turns this choice into one setting with two options.

**Ask me first** is where everyone starts. Telos reads and researches right away, because looking something up doesn't change anything. Emails, posts and other changes wait for your approval.

**Autopilot** lets changes run right away and shows them in your chats afterward. An owner or admin turns it on, and can go back at any time.

Some things stay with people even on Autopilot. Refunds and delicate customer cases still come to you. Deleting things and moving money stay in the app where they belong, so you'd do those yourself. And when someone asks Telos for a change from Slack, that change waits for approval too.

One detail needs a little planning. An automation you've switched on runs its own steps without asking each time, since that's the point of it. So the moment to look closely is before you turn it on, when you can read each step and run a test. [How to automate tasks with AI](/blog/how-to-automate-tasks-with-ai/) shows that stage in full.

## When to Use Ask Me First

Keep approvals on when a mistake would be hard to take back. Ask yourself, "If this is wrong, can I fix it before anyone is hurt or annoyed?" If the answer is no, a person should see it first.

- **Anything a customer reads.** You can't unsend a wrong flight time.
- **Money.** Invoices, discounts, refunds and prices.
- **Promises.** Dates, guarantees and anything that sounds like a contract.
- **Sensitive moments.** A client cancelling a honeymoon needs a human reply from the first word.
- **Anything new.** Every job starts here for a few weeks, even the easy ones.

## When Autopilot Makes Sense

Autopilot makes sense when the task is frequent, the pattern is steady and a slip is easy to undo. It should also have earned it. At our travel agency, a job can move up when all of these are true:

- The last 20 results were approved with no edits.
- A mistake could be fixed in under five minutes.
- Nobody outside the company would be upset by one.
- Someone's name is on it, and they look at the record every week.

If a job slips, move it back without any drama. A new season, new prices or a new supplier are all fair reasons to watch it closely again.

Because Telos has one Autopilot setting for the whole workspace, think about your riskiest regular task before you turn it on. Plenty of teams stay on Ask me first for good and use automations for the few steps that can run alone. That's a perfectly happy place to be.

## Why People Approve Mistakes

Reviewing sounds easy, and research suggests it's harder than it looks. In [an experiment with 2,784 people](https://arxiv.org/abs/2509.08514), participants checked suggestions made by AI. When flagging an error meant they also had to correct it, they engaged less and accepted more wrong suggestions. People who were skeptical of AI caught more errors than those who were keen on it.

There's a name for this habit: automation bias, the tendency to lean too heavily on what a machine suggests. The EU's AI Act [mentions it directly](https://artificialintelligenceact.eu/article/14/) in its rules on human oversight of high-risk systems.

You can picture how it happens. It's 4:50 on a Friday, there are 30 drafts to approve, and the first 12 were fine. By number 13, the adviser is reading the names and nothing else. Number 19 has the wrong month.

## How to Review AI Work Well

The answer is to ask for fewer approvals and make each one easier to do properly.

### Send only what needs a decision

If your team approves 40 things a day, some of those shouldn't need approval. Move the harmless ones out, so attention goes to the ones that count.

### Check the facts before the wording

Smooth writing makes everything look right. Read the name, the date, the amount and the promise first. Our travel advisers say the date out loud with its weekday, because "Friday the 9th" is easier to doubt than "04/09".

### Make fixing it easy

Since extra effort made people accept more errors in that study, let reviewers reject a draft with one click and a short reason. "Wrong month" is enough. The correction can come next.

### Approve in small batches

Ten at a time, twice a day, beats 30 on a Friday afternoon. Put it in the calendar when people are fresh.

### Slip in a check on the checker

Once a month, look back at a handful of approved items and see whether a mistake got through. Do it kindly. You're testing the process, and nobody should feel watched.

## Approvals Outside Your Own Team

Sometimes the person who needs to say yes is a client. A hotel that the travel agency promotes may want to see each post before it goes live, and passing screenshots back and forth gets old quickly.

[Capybaroar](https://capybaroar.com?utm_source=morningtelos&utm_medium=blog&utm_campaign=human-in-the-loop-ai) is a social media platform with an agent that drafts posts for you to check, and its Pro plan at $49 a month adds client approvals. It covers social media only, so your email and invoices would still need their own checks.

## A Simple Approval Policy to Copy

Write yours down, even if you're a team of two. It saves a debate each time a new task appears.

> **What AI may do alone:** look things up, summarize, sort email, add new inquiries to the CRM.
>
> **What needs a yes:** anything sent to a client, any price or date, any social post.
>
> **What AI never does:** issue refunds, delete records, reply to complaints about safety.
>
> **Who approves:** the adviser who looks after the client. If they're away, the office lead.
>
> **When we review this:** the first Monday of each quarter.

For a longer version that also covers data and tools, start from our [AI policy template](/blog/ai-policy-template/).

[[OFFER]]

## Conclusion

Human-in-the-loop AI works when the checks sit where they matter: customers, money, promises and anything you can't undo. Keep those few, review them while you're fresh, and let the harmless tasks earn their freedom over time.

A good first step is to write the five-line policy above with your own examples. Then [try Morning Telos free for 14 days](https://chat.morningtelos.com/#signup?utm_source=article&utm_medium=human-in-the-loop-ai) on Ask me first, and count how many drafts you approve without changing a word.

You'll know when you're ready to loosen the reins, and there's no prize for rushing.
