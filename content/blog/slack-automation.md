---
title: "Slack Automation: Examples You Can Copy"
description: "Copy 10 Slack automation examples for updates, requests, sales and onboarding, with exact messages, setup steps for Workflow Builder, and plan limits."
category: how-to-automate
date: 2027-03-24
cover: "Slack automation"
image: /img/blog/slack-automation.webp
image_alt: "Slack automation, over a pixel sunrise"
team: [archon, alexander]
offer:
  kicker: "Morning Telos"
  title: "Ask once, and get the report every Friday"
  text: "Tell Telos what you'd like posted in Slack. It gathers the numbers, writes the update and shows you before it goes out."
  points:
    - "Builds automations from a chat"
    - "Reads your sales, email and calendar apps"
    - "New automations stay off until you turn them on"
    - "One price for your whole team"
  cta: "Start your free trial"
faqs:
  - q: "Can I automate Slack on the free plan?"
    a: "You can do a little. Workflow Builder needs a paid plan, but a free workspace can still install up to 10 outside apps, and many of them post reminders or updates by themselves. If your needs are small, one well-chosen app may be all you want for now."
  - q: "Do Slack workflows require coding?"
    a: "They don't. In Workflow Builder you choose how a workflow starts, then add steps from a list, such as sending a message or collecting a form. It feels a bit like filling in a recipe card. Developers can add custom steps for unusual needs, though most small teams never have to."
  - q: "Can a Slack workflow use information from other apps?"
    a: "Yes, through connector steps. These let a workflow act in another service, for example adding a row to a Google spreadsheet or creating a Zoom meeting. Someone needs to sign in to that service before the step can run. If your workspace approves apps centrally, an admin may need to say yes first."
  - q: "What happens when the person who built a workflow leaves?"
    a: "It's best to plan for that on day one. Add a second workflow manager in the workflow's settings, since managers can edit, unpublish and delete it. Keep a short list of what's running and why as well. Then, when someone moves on, the reminder that everyone relies on won't turn into a mystery."
  - q: "What should I use for reports that need real numbers?"
    a: "Morning Telos is a good fit for that. Telos reads the apps you connect, writes the update in plain words, and posts it to Slack once you've approved it. For fixed messages that never change, such as a Monday reminder or a request form, Slack's Workflow Builder is the lighter choice and comes with paid Slack plans."
---

> **Short answer:** The easiest Slack automations to start with are a scheduled reminder, a request form and a welcome message. You can build all of them in Slack's Workflow Builder, which comes with paid plans from $7.25 per user a month. For updates that need real numbers, such as a weekly sales post, use an AI assistant that can read your other apps.

Slack automation takes care of the messages somebody on your team types again and again. "Please send your hours by 2." "Where do I ask for time off?" "How did we do this week?" Each one takes a minute, and together they take the calm part of someone's morning.

By the end of this guide, you'll have 10 examples to copy, with many of the messages written out. You'll know which ones Slack can do by itself, which need help from another tool, and how to build your first.

We'll follow a made-up wholesale bakery with 14 people. Bakers start at 9 p.m., drivers leave at 5 a.m., and the office opens at 9, so Slack is the one place they all meet.

## What Is Slack Automation?

**Slack automation is setting up messages, forms and tasks in Slack to run by themselves when something happens or at a set time.**

Every automation has two parts. The trigger is what starts it, such as a time of day, a new message or an emoji. The steps are what it does next. "Every Friday at 11, post the hours reminder in #team" has one of each.

## Slack Automation Tools

You have three main ways to do it, and many teams mix them.

| Tool | Good for | Cost |
|---|---|---|
| Workflow Builder | Reminders, forms and welcome messages inside Slack | Included in paid Slack plans |
| Slack apps | Alerts from another service, such as a calendar or CRM | Varies, and some are free |
| An AI assistant such as Telos | Updates that need reading, numbers or writing | Morning Telos is $59 a month for the whole team |

Slack Pro is [$7.25 per user a month](https://slack.com/pricing) billed yearly, or $8.75 billed monthly. For the bakery's 14 people, that's about $102 a month on yearly billing. The Business+ plan, at $15 billed yearly, adds a way to build a workflow by describing it.

![The Slack Workflow Builder page](/img/blog/shots/slack-workflow-builder.webp)

## How to Build a Slack Automation

These steps come from [Slack's own guide](https://slack.com/help/articles/17542172840595-Build-a-workflow--Create-a-workflow-in-Slack), and a first reminder is a gentle one to learn on.

1. In the desktop app, click **Agents & tools** in the sidebar. (Some workspaces show **Tools** instead.)
2. Under **Workflows**, click **New**, then **Build Workflow**.
3. Click **Choose an event** and pick what starts it, such as **On a schedule**.
4. Set the date, time and how often it repeats, then click **Continue**.
5. Add a step, such as sending a message to a channel, and write the message.
6. Click **Finish Up**, check the details, then click **Publish**.

Tip: point it at a private test channel first, so any typos stay between you and Slack.

If you'd prefer a head start, open **Templates** at the top of the Workflows page and adapt one.

## Slack Automation Examples for Team Updates

### 1. The Friday hours reminder

**Trigger:** every Friday at 11 a.m. **Step:** post in #team.

```
Happy Friday, everyone. Please send your hours by 2 p.m. today,
so payroll goes out on time.
Forgot a shift? Reply here and Nadia will help.
```

Giving the reason ("so payroll goes out on time") often helps more than a second reminder does.

### 2. The written standup

**Trigger:** weekdays at 9 a.m. **Step:** ask the questions, and let people reply in a thread.

```
Good morning. When you have a minute, reply in this thread:
1. What are you working on today?
2. Is anything in your way?
```

Two questions get answered. Six get skipped. If you want more formats, there are plenty in our [daily standup templates](/blog/daily-standup-template/).

### 3. The shift handover

**Trigger:** every day at 4:30 a.m., before the bakery's night team goes home. **Step:** post a form link in #kitchen that asks what's done, what's short and what the day team should know.

## Slack Automation Examples for Requests

### 4. The time-off request

**Trigger:** someone clicks a link in the channel. **Steps:** a form asks for the dates and any notes, then a message goes to the manager with a button to respond.

It beats a direct message because nothing gets lost under a photo of someone's dog.

### 5. The repair request

**Trigger:** a link in #kitchen. **Steps:** a form asks what broke, where it is, and how urgent it is, then posts the answers in #repairs.

```
Repair needed: [item]
Where: [place]     Urgent: [yes / this week / whenever]
Reported by: [name]
```

A connector step can add the same details to a Google spreadsheet, so in six months you'll know which oven keeps acting up.

### 6. The keyword helper

**Trigger:** a message that includes certain words, such as "wifi password". **Step:** reply with where to find the answer.

You can use [up to five keyword conditions in up to 20 channels](https://slack.com/help/articles/43844341409811-Create-a-Slack-workflow-that-starts-with-a-keyword). It helps to pick phrases over single words, because a word like "order" comes up in a bakery all day long.

## Slack Automation Examples for New People

### 7. The welcome message

**Trigger:** someone joins #team. **Step:** send them a direct message.

```
Welcome, [name]. We're glad you're here.
A few things that help on day one:
- Shifts are posted in #schedule every Thursday
- Questions go in #ask-anything, and no question is too small
- Nadia in the office can help with pay and paperwork
```

New people are usually thinking, "Who do I ask, and will I look silly?" This settles both before lunch.

### 8. The first-week check-in

**Trigger:** the manager starts it from a link. **Step:** ask the new person how things are going and what they wish they'd been told. Those answers will improve your welcome message.

## Slack Automation Examples for Sales

### 9. The new lead alert

**Trigger:** a form on your website or a new record in your CRM, which is your customer database. **Step:** post the lead with one named owner. If you use HubSpot, our [Slack and HubSpot guide](/blog/slack-hubspot-integration/) covers the setup.

```
New wholesale inquiry: Corner Café, wants 40 croissants a day
Owner: @Theo. Please call before noon.
```

### 10. The weekly sales post

**Trigger:** every Friday at 4 p.m. **Step:** share the week's results in #sales.

This one is the hardest to do with fixed steps. A reminder to post the numbers is easy to schedule. The numbers themselves live in another app, and someone has to find them, add them up and say what they mean.

## How to Build the Weekly Sales Post With Telos

[Morning Telos](/ai-employees/ai-automation-builder/) is an AI assistant for your whole company that connects to Slack and the apps your numbers live in. You build the post by asking for it, and you approve what gets posted.

The bakery's owner would start with one good answer:

> @Telos how did wholesale do this week, compared with last week? Name any customer who ordered less than usual.

Telos reads the connected sales app and writes a reply along these lines (with made-up figures for our bakery):

```
Wholesale this week: $18,400, up $1,150 from last week
New: Corner Café, 40 croissants a day from Monday
Down: Harbor Hotel ordered 30% less than usual
Worth a call: Harbor Hotel, before their Tuesday order
```

If something's off, say so in plain words, such as "leave out samples". Once it reads well, type "do this Fridays at 4pm", check the name and time, and turn it on.

The same approach works for catching up. This is a recap of a busy channel, with the two messages that still need an answer marked:

![Telos recaps a Slack channel in a table and marks the messages that need a reply (example data)](/img/blog/shots/app-slack-recap.webp)

Two honest notes. Telos can only report on apps you've connected, so sales written on paper won't be counted. And for a plain reminder like example 1, Workflow Builder is enough, so there's no need to spend AI credits on it.

## Good Things to Know Before You Automate Slack

### Free workspaces have limits

Slack's free plan [doesn't include Workflow Builder](https://slack.com/help/articles/27204752526611-Feature-limitations-on-the-free-version-of-Slack), and existing workflows stop if you move down from a paid plan. Keep that in mind before you downgrade to save money.

### More messages can mean less reading

Each automated post uses up a little of your team's attention. Try a one-month rule: if nobody has replied to it or acted on it in a month, turn it off and see if anyone notices.

### Some messages need a person

Praise, bad news and changes to someone's job should come from you. An automated "Great work this week" tends to feel empty, because people can usually tell.

### Public posts belong in another tool

Slack automations talk to your team. If you'd also like Friday's news to reach customers on Instagram or LinkedIn, a scheduler such as [Capybaroar](https://capybaroar.com?utm_source=morningtelos&utm_medium=blog&utm_campaign=slack-automation) can help. It's a social media tool that schedules posts to 14 networks and drafts a week of them for you to check, from $29 a month.

[[OFFER]]

## Conclusion

Good Slack automation is small and useful: a reminder with a reason, a form that saves a hunt, a welcome that answers the first question. Start with the message you've typed most often this month, because you already know people need it.

When you're ready for the updates that need real numbers, [try Morning Telos free for 14 days](https://chat.morningtelos.com/#signup?utm_source=article&utm_medium=slack-automation) and ask it how this week went. If you like the answer, make it a Friday habit.

Then let Slack remind everybody about their hours, while you finish your coffee.
