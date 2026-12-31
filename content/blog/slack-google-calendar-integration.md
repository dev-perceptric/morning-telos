---
title: "Slack and Google Calendar Integration Guide"
description: "Set up the free Slack and Google Calendar integration step by step: reminders, status sync, events from Slack, fixes for sync issues, and what AI can add."
category: how-to-automate
date: 2027-02-26
cover: "Slack + Google Calendar"
image: /img/blog/slack-google-calendar-integration.webp
image_alt: "Slack + Google Calendar, over a pixel sunrise"
team: [alexander, archon]
offer:
  kicker: "Morning Telos"
  title: "Ask Slack to find the time"
  text: "Telos reads your team's calendars, offers times that work and prepares the invite for you to approve."
  points:
    - "Works in Slack channels and direct messages"
    - "Connects to Google Calendar and Outlook"
    - "Prepares you for each meeting"
    - "One price for your whole team"
  cta: "Start your free trial"
faqs:
  - q: "Is the Google Calendar app for Slack free?"
    a: "Yes, the app itself is free, and it works on Slack's free plan. Your reminders, invitations and status sync are all covered. Two extras need a paid Slack plan: the daily schedule message, and Google Calendar steps inside Workflow Builder, which is Slack's own automation tool."
  - q: "Can my coworkers see my private events?"
    a: "The status the app sets says only \"In a meeting\" or \"Out of Office\", and it never includes the meeting's name. Your reminders come to you in the app's own messages. If you choose to share an event invitation in a channel, though, people in that channel will see it, so check which conversation is selected first."
  - q: "Can I connect more than one calendar?"
    a: "You can add as many calendars as you like from the Google account you've connected, which is handy for a shared project or room calendar. Status sync is the exception. It only follows your primary calendar, so an event that lives on a shared calendar won't change your Slack status."
  - q: "Does this work with Outlook Calendar as well?"
    a: "Slack has a separate Outlook Calendar app for that. The idea is the same: install the app, link your account, then turn on status syncing. If half your team uses Google and the other half uses Outlook, both apps can sit in one workspace, and each person connects the one they use."
  - q: "What's the easiest way to book group meetings from Slack?"
    a: "For a quick internal meeting, use Create event in the Google Calendar app, since it suggests times when everyone is free. For anything with more back and forth, Morning Telos is a good choice. You can ask Telos in Slack for a time that suits everyone, and it prepares the invite for your approval. If clients book you directly, a booking page such as Calendly is a better fit."
---

> **Short answer:** Install the free Google Calendar app from the Slack Marketplace, then have each person open the app in Slack and connect their own Google account. You'll get event reminders, invitations you can answer in Slack, and a status that changes to "In a meeting" by itself. It takes a few minutes per person.

A Slack and Google Calendar integration puts your next meeting where you already are. You get a nudge before the call, you can say yes to an invite without opening another tab, and your coworkers can see you're busy before they write "Got a sec?"

By the end of this guide, you'll have the free app running, your status syncing, and a fix ready for the day it stops updating. We'll also look at what the free app leaves to you, and how an AI assistant can help with that part.

Our made-up example is an architecture firm with nine people. They spend half the week on building sites, so knowing who's reachable matters more to them than another reminder.

## What Does the Slack and Google Calendar Integration Do?

**The Slack and Google Calendar integration is a free app that sends your calendar reminders and invitations to Slack, lets you create and answer events there, and updates your Slack status when you're in a meeting.**

Here's what you get, and what depends on your Slack plan:

| Feature | Slack Free | Paid Slack plans |
|---|---|---|
| Event reminders and invitations | Yes | Yes |
| Create events from Slack | Yes | Yes |
| Status sync ("In a meeting") | Yes | Yes |
| Daily schedule message | No | Yes |
| Google Calendar steps in Workflow Builder | No | Yes |

Slack's paid plans [start at $7.25 per user a month](https://slack.com/pricing) billed yearly, or $8.75 billed monthly. For our nine architects, that's about $65 a month on yearly billing. There's no need to upgrade for the calendar app alone, because the parts most people use are free.

![The Google Calendar app in the Slack Marketplace, with the price shown as free](/img/blog/shots/slack-google-calendar.webp)

## How to Connect Google Calendar to Slack

These steps follow [Slack's help guide](https://slack.com/help/articles/206329808-Google-Calendar-for-Slack) for the desktop app. One person does step 1, and everyone does steps 2 to 4.

### Step 1: Install the app for your workspace

Open the [Google Calendar page](https://slack.com/marketplace/ADZ494LHY-google-calendar) in the Slack Marketplace and click **Add to Slack**. Click **Allow** to give it access, then **Open Slack**. If your workspace needs an admin to approve new apps, you may have to wait for that, so it's worth asking before you promise the team it'll be ready today.

### Step 2: Connect your Google account

In Slack, click **Agents & tools** in the sidebar, then **Apps**, and search for Google Calendar. On the app's Home tab, click **Connect an account** and follow the prompts. If you don't see Agents & tools, look for **Tools**, which may be tucked under **More**.

Tip: check which Google account is selected before you approve. It's easy to connect a personal one by accident, and then wonder why Slack only knows about your dentist.

### Step 3: Choose your calendars

On the Home tab, click **Connect Calendar** (or **Settings**, if you've been here before). Pick a calendar under **Accounts**, then reopen the menu to add another. Our architects each add their own calendar plus the shared "Site visits" one.

### Step 4: Set your reminders

Go to **Settings**, then **Notification Preferences** under your calendar. You can choose what you hear about and how early the reminder arrives. Ten minutes suits a video call. Someone driving to a building site would want longer.

Reminders for events with a video link also include a button to join once the meeting has started, which saves the usual hunt for the link.

## How to Sync Your Slack Status With Google Calendar

Open the Google Calendar app in Slack, click **Settings** on the Home tab, and turn **Status Sync** on. From then on, the app sets your status for you.

The rules behind it explain most of the "Why didn't it change?" moments:

- **"In a meeting"** appears when the event has other people invited. A block you made for yourself won't trigger it.
- **"Out of Office"** appears when the event title contains OOO or PTO.
- **Only accepted or busy events count.** An invite you haven't answered may not change anything.
- **Your own status wins.** If you typed "On site until 3", the app leaves it alone.
- **Overlapping events are skipped.** Two meetings at once means no update.

That first rule catches our architects. A site visit on a calendar with nobody else invited leaves them looking available while they're up a scaffold. Adding a colleague to the event, or setting the status by hand, solves it.

## How to Create and Answer Events From Slack

Click **Create event** on the app's Home tab, add a title and guests, and pick a time. The **Available times** menu suggests slots when everyone invited is free, which beats asking nine people one by one.

If you'd like the group to see it, leave **Share this meeting with** checked and choose a channel. Uncheck it for anything private. Guests get a message from the app and can respond right there.

To see what's ahead, use **Today**, **Tomorrow** or **Select a date** on the same tab.

## Slack and Google Calendar Automations

On a paid Slack plan, Workflow Builder adds two ready-made templates. One creates a Google Calendar event from Slack. The other adds people to a meeting when they react to a message with an emoji, which is a friendly way to fill an optional lunch talk.

If you're on the free plan, a connector such as Zapier can link the two apps in other ways. It has templates that post new Google Calendar events to a channel, for instance. Zapier's [free plan](https://zapier.com/pricing) includes 100 tasks a month, and a task is one completed action, so a busy shared calendar can use those up.

A small word of caution on posting every event to a channel: people mute channels that talk too much. One message each morning usually gets read, and thirty through the day don't.

## Fixing Slack and Google Calendar Sync Issues

If events are missing or out of date, reconnecting usually comes first. Slack suggests this:

1. Open the Google Calendar page in the Slack Marketplace.
2. Click the **Configuration** tab.
3. Under **Your Authorization**, click **Revoke**.
4. When the page reloads, click **Add to Slack** to connect again.

Before you do that, it's worth checking two quicker causes. The event may be on a calendar you haven't added in Settings, or it may sit on a shared calendar, which can send reminders but never changes your status.

## How to Use Telos With Slack and Google Calendar

The free app tells you what's on the calendar. Finding a time, moving things around and getting ready are still up to you, and that's where an assistant helps.

[Morning Telos](/ai-employees/ai-scheduling-assistant/) is an AI assistant for your whole company that works in Slack and connects to your calendar. An owner or admin sets it up once: open **Settings**, then **Integrations** in Telos, and connect [Slack](/integrations/slack/) and [Google Calendar](/integrations/google-calendar/). Invites and other changes wait for your approval.

Then you ask in plain words. A project lead at the architecture firm might write:

> @Telos find an hour this week when Dana, Luis and I are all in the office.

Telos reads the calendars, suggests a couple of times, and prepares the invite. The day before a client meeting, the same assistant can gather the last emails and the open questions. You can also ask it to look at a channel you missed while you were out on a site:

![Telos sums up a Slack channel and marks which messages still need an answer (example data)](/img/blog/shots/app-slack-recap.webp)

If the answer is useful, type something like "do this every weekday at 8am", check the details and turn it on.

It costs [$59 a month](https://chat.morningtelos.com/#signup?utm_source=article&utm_medium=slack-google-calendar-integration) for the whole workspace, with 4,000 AI credits. That's more than you need if reminders and a status are all you're after, so start with the free app and see what's still taking your time.

One job neither of them does is answer the phone. If clients call to book visits while your team is out, [RiseLocale](https://riselocale.com?utm_source=morningtelos&utm_medium=blog&utm_campaign=slack-google-calendar-integration) is an AI phone agent that picks up day and night and books appointments. Its prices aren't published yet, so you'd need to ask.

## Slack and Google Calendar Best Practices

### Agree what a status means

Decide as a team whether "In a meeting" means "don't message" or "I'll reply later". The app can show the status, and only you can agree on the manners.

### Put OOO in time-off titles

"Lisbon at last" is a wonderful event name, and it won't tell Slack you're away. "OOO: Lisbon" will.

### Keep reminders to one place

If your phone, browser and Slack all buzz for the same call, you'll start ignoring every one of them. Pick the place you look at most, and turn the others down.

[[OFFER]]

## Conclusion

The free Google Calendar app covers what most teams need from Slack: timely reminders, quick replies to invites, and a status that's right most of the time. Install it, turn on Status Sync, and teach everyone the OOO trick.

A good next step is to set it up yourself today and use it for a week before you bring in the team, so you can answer their questions. When finding times becomes the slow part, [try Morning Telos free for 14 days](https://chat.morningtelos.com/#signup?utm_source=article&utm_medium=slack-google-calendar-integration) and let it do the looking.

Here's to fewer "Are you free?" messages, and a calmer start to every call.
