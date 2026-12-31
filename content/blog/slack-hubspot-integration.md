---
title: "Slack and HubSpot Integration: How to Set It Up"
description: "Set up the free Slack and HubSpot integration in a few steps, choose useful alerts, search records with slash commands, and see what each plan includes."
category: how-to-automate
date: 2027-03-19
cover: "Slack + HubSpot"
image: /img/blog/slack-hubspot-integration.webp
image_alt: "Slack + HubSpot, over a pixel sunrise"
team: [midas, archon]
offer:
  kicker: "Morning Telos"
  title: "Ask about your deals right in Slack"
  text: "Telos reads your HubSpot records, answers in the channel and prepares the update or follow-up for you to approve."
  points:
    - "Works in Slack channels and direct messages"
    - "Reads deals, contacts, notes and tasks"
    - "Drafts the follow-up email"
    - "One price for your whole team"
  cta: "Start your free trial"
faqs:
  - q: "Does the Slack app work with HubSpot's free plan?"
    a: "Yes. HubSpot lists the connection as available on all products and plans, so free accounts can get notifications, search records and create tasks from Slack. Custom Slack messages sent by a workflow are the main thing you'd miss, because those need a Professional or Enterprise subscription."
  - q: "Why am I not getting HubSpot notifications in Slack?"
    a: "A common cause is that your HubSpot and Slack accounts use different email addresses, so HubSpot can't tell who you are. Link them under the Slack app's user mappings in HubSpot settings. After that, check that the Slack switch is on in your own notification settings. For a private channel, make sure the HubSpot app has been added to it."
  - q: "Can I connect two Slack workspaces to one HubSpot account?"
    a: "HubSpot allows only one Slack workspace for each account through this integration. The reverse is possible, so one Slack workspace can be linked to several HubSpot accounts, and Slack will ask which one you mean. If you work with an outside partner, a shared channel through Slack Connect is often the easier route."
  - q: "Can I update a deal without leaving Slack?"
    a: "You can move a deal to another stage from Slack. Search for it with the /hs-search-deal command, then choose Update deal stage. You can also create contacts, companies, deals, tasks, tickets and notes. For bigger edits, such as changing many fields or a whole list of records, opening HubSpot is still quicker."
  - q: "What can I add if alerts aren't enough?"
    a: "If you'd like answers and drafts as well as alerts, Morning Telos is a good next step. You can ask Telos in Slack which deals have gone silent, and it prepares the follow-ups and HubSpot updates for you to approve. If you only need fixed alerts when a deal changes, HubSpot's own workflows on a Professional plan will do that well."
---

> **Short answer:** In HubSpot, open the Marketplace, search for Slack, click Install and allow access. You'll need to be a HubSpot Super Admin (or have App Marketplace permissions) and a Slack admin. Then each person turns on Slack under Notifications in HubSpot. The app is free and works on every HubSpot plan, while custom alerts through workflows need Professional or Enterprise.

The Slack and HubSpot integration brings customer news to the place your team already talks. A form comes in, a task is due, a deal gets a new note, and the right person hears about it without keeping another tab open all day.

By the end of this guide, you'll have the app connected, a small set of alerts people will read, and the commands for looking up a customer mid-conversation. We'll cover what your plan includes too, since that's where most surprises come from.

Our example is a made-up company that rents coffee machines to offices. It has eight people, two of them in sales, and a HubSpot account full of trial requests.

## What Does the Slack and HubSpot Integration Do?

**The Slack and HubSpot integration is an app made by HubSpot that sends CRM notifications to Slack and lets you search, create and update HubSpot records from there.** (A CRM is the database where you keep contacts and deals.)

What you can do depends on your HubSpot plan:

| Feature | HubSpot plans |
|---|---|
| Your own notifications (mentions, forms, tasks) in Slack | All plans |
| Search and share records with slash commands | All plans |
| Create tasks, tickets, notes, contacts and deals from Slack | All plans |
| Link a Slack channel to a company or deal | All plans |
| Custom Slack messages sent by workflows | Professional and Enterprise |
| New Slack channels created by workflows | Professional and Enterprise |

HubSpot's Sales Hub Professional is [$90 per seat a month](https://www.hubspot.com/pricing/sales/starter) billed yearly, plus a one-time $1,500 onboarding fee. That's a lot to pay for nicer alerts, so see how far the free part takes you first.

![The Slack app page in the HubSpot Marketplace](/img/blog/shots/hubspot-slack.webp)

## Before You Connect Slack and HubSpot

Check your permissions, because this is where setup tends to stall. [HubSpot's guide](https://knowledge.hubspot.com/integrations/how-do-i-use-the-slack-integration) asks for two things:

- **In HubSpot:** you're a Super Admin or have App Marketplace permissions.
- **In Slack:** you're an administrator of the workspace.

If those are two different people, put them on a five-minute call together. Also be sure you've picked the right workspace, since a HubSpot account can connect to only one through this app.

## How to Connect Slack to HubSpot

### Step 1: Install the app

In HubSpot, click the **Marketplace** icon in the top bar and choose **HubSpot Marketplace**. Search for **Slack**, then click **Install**. Slack opens in a new tab. Look over the permissions, click **Allow**, and you'll be sent back to HubSpot.

### Step 2: Match your email addresses

HubSpot works out who you are in Slack by your email address. If you use the same one in both, you can skip this step. Otherwise, go to **Settings**, then **Integrations** and **Connected Apps**, click **Slack**, open the **Settings** tab and find **User mappings**. Click **Connect account**, enter your Slack email, and press **Verify** in the message Slack shows you.

At the coffee machine company, one salesperson signed up for Slack years ago with a personal address. Without this step, her alerts would have nowhere to go.

### Step 3: Turn on your notifications

Each person does this for themselves. In HubSpot settings, open **Notifications**, then the **Other apps** tab, and switch **Slack** on. Under **What you get notified about**, tick the topics you want and save.

Try starting with only a few, such as new form submissions, mentions of you, and tasks that are due. It's much easier to add an alert you miss than to win back people who've muted the app.

### Step 4: Add the app to private channels

For a private channel, you need to add the HubSpot app to it first, and repeat that for each one. This explains many cases of "the channel isn't in the list".

## How to Send HubSpot Deal Updates to a Slack Channel

You can link a company or deal to a channel, so new activity on that record shows up there. Open the record in HubSpot, find the **Slack** card in the right sidebar, and click **Associate Slack channel**. Pick an existing channel or create a new one, then choose which activity to send: calls, notes, emails, tasks or meetings.

Save this for deals that several people work on. When the coffee company is bidding for a 12-floor office building, sales, delivery and the owner all want to follow along. A two-machine order doesn't need its own channel.

One detail to remember is that emails show up only if you send them from HubSpot or they've been logged to it. A reply from your ordinary inbox [won't appear in the channel](https://knowledge.hubspot.com/integrations/manage-your-notifications-in-slack).

## HubSpot Slash Commands for Slack

A slash command is a shortcut you type in the message box. These are some of the most useful from [HubSpot's list](https://knowledge.hubspot.com/integrations/use-the-slack-integration):

| Type this | To find |
|---|---|
| `/hs-search-contact Dana Reed` | A person |
| `/hs-search-company Northside Print` | A company |
| `/hs-search-deal Northside` | A deal, with a button to change its stage |
| `/hs-search-my-deal Northside` | Only deals assigned to you |
| `/hs-search-ticket broken grinder` | A support ticket |
| `/hs-report-company Northside Print` | Key numbers for a company |

Search commands return the first three matches, and only you can see them until you choose to post one. They work in public channels and in private channels that include the HubSpot app. In a direct message, nothing happens, which can look like a fault when it's really a limit.

You can also turn a message into work. Hover over it, click the three dots, and choose **Create a task**, **Create a ticket** or **Create a note**. When someone writes "Northside wants a second grinder", it becomes a task before anyone forgets.

## HubSpot Workflow Alerts in Slack

With a Professional or Enterprise plan, a workflow can post a message you've written yourself. In the workflow editor, click the plus icon, open the **Slack** section under **Integrated apps**, and choose **Send a Slack notification**. Pick the people or channels, write the message, and add details from the record.

You can include action buttons as well, such as **Create task** or **Log call**, so the person who reads the alert can act on it there.

A good alert answers the reader's first questions: who is it, what do they want, and what do I do?

```
New trial request: [Company], [number] staff
They want: [machine type], starting [date]
Owner: @[name]. Please call before noon today.
```

Compare that with "New form submission". Both arrive at the same moment, and it's easy to guess which one gets a phone call.

## How to Use Telos With Slack and HubSpot

The HubSpot app tells you something happened. The next job is deciding what to do about it, and that's where [Morning Telos](/ai-employees/ai-sales-rep/) can help. It's an AI assistant for your whole company, and it connects to both [Slack](/integrations/slack/) and [HubSpot](/integrations/hubspot/).

An owner or admin connects each app once in Telos, under **Settings** and then **Integrations**. After that, someone in sales can write in a channel:

> @Telos which trial requests from last week haven't heard from us?

Telos checks HubSpot, answers in the channel so everyone sees it, and drafts a message for each one. You approve the emails and any changes to HubSpot. If Monday's answer is useful, ask for it every Monday at 8.

You can describe an automation, too. Here, a quote form adds a contact to HubSpot and sends an email, and it stays off until someone turns it on:

![An automation in the Morning Telos app that adds a quote request to HubSpot and emails the owner (example data)](/img/blog/shots/app-automation.webp)

Morning Telos is [$59 a month](https://chat.morningtelos.com/#signup?utm_source=article&utm_medium=slack-hubspot-integration) for the whole workspace, with 4,000 AI credits. If all you want is a ping when a form comes in, the free HubSpot app already does that well, and you can stop there.

## Live Chat From HubSpot in Slack

HubSpot can also send new website chats to a Slack channel, where your team can reply in the thread. The switch is under the Slack app's **General settings**, in **Bring conversations to Slack**. It suits a team that gets a handful of chats a day and likes to answer in person.

If chats arrive faster than you can answer, a help desk with AI may suit you better. [MagpieReply](https://magpiereply.com?utm_source=morningtelos&utm_medium=blog&utm_campaign=slack-hubspot-integration) is an AI help desk that answers chat and email from your own help content and hands the hard questions to a person. It starts at $49 a month for 300 AI conversations, so work out your monthly volume before you compare.

## Common Slack and HubSpot Integration Mistakes

### Sending every alert to one channel

When form fills, deal changes and task reminders land together, people skim past all of them. Give new leads their own channel, and let personal reminders go to the person.

### Alerting everybody

"Someone should call them" often ends with nobody calling. Name one owner in each message, so it's clear whose turn it is.

### Leaving the app easy to remove

Someone tidying up Slack could disconnect HubSpot by accident. HubSpot suggests turning on the **Approved Apps** setting in Slack, which keeps people who aren't admins from removing it.

[[OFFER]]

## Conclusion

The free Slack and HubSpot integration covers a lot: alerts for the things you care about, quick lookups, and tasks made from messages. Sort out the permissions, match the email addresses, and begin with a few alerts.

Then watch what happens for a week. If the alerts arrive and the follow-ups still wait, that's the part to work on next, and you can [try Morning Telos free for 14 days](https://chat.morningtelos.com/#signup?utm_source=article&utm_medium=slack-hubspot-integration) to see the drafts it prepares.

Somewhere in there is a customer hoping you'll call back today. Now you'll know about it in time.
