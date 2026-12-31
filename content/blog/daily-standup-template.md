---
title: "Daily Standup Templates and Questions"
description: "Copy a daily standup template for in-person, remote, and Slack teams, with a 15-minute standup meeting agenda and better questions than \"any blockers?\""
category: templates
date: 2027-02-25
cover: "Daily standup templates"
image: /img/blog/daily-standup-template.webp
image_alt: "Daily standup templates, over a pixel sunrise"
team: [cleo, alexander]
manual:
  title: "Spending standup reading out the task board?"
  text: "The board already knows what moved. Telos checks it each morning and lists what's done, what's stuck, and what to talk about first, so the meeting can go to the problems."
  link_text: "See the standup Telos prepares"
  link: "/solutions/engineering/"
offer:
  kicker: "Morning Telos"
  title: "Standup, ready before standup"
  text: "Pick a time, and Telos reads your task board and prepares a short summary before your team meets."
  points:
    - "What moved since yesterday"
    - "Blocked work listed first"
    - "Ready each weekday at the time you set"
    - "Works in Slack, where your team already is"
  cta: "Start your free trial"
  side_title: "Shorter standups"
  side_text: "Telos has the summary ready before you meet."
promo: "[Telos](/ai-employees/ai-scheduling-assistant/) can check your board every weekday morning and have the standup summary ready, with the blocked work at the top."
templates:
  meetings:
    - title: "Classic 15-minute standup meeting agenda"
      text: |
        DAILY STANDUP
        Every weekday, [Time], [Place or link]
        Today's host: [Name]

        0:00   Host reads the goal for the week: [Goal]
        0:01   Each person, about 1 minute:
               What did I finish since we last met?
               What will I work on today?
               What's in my way?
        0:11   Host reads back what's stuck, and who will help
        0:13   Anything the whole team must know today
        0:15   Finish. People who need to talk longer stay on.

        To discuss after: [Topic], [Names]
    - title: "Walk-the-board standup"
      text: |
        STANDUP BY TASK, [Date]
        Open the board. Start with the column closest to done.

        ALMOST DONE
        [Task], [Name]: What does it need to be finished today?

        IN PROGRESS
        [Task], [Name]: Is it moving? If it's been here [n] days, who can help?

        STUCK
        [Task], [Name]: What are we waiting for, and who will chase it?

        NOT STARTED
        Does anyone have room to pick something up? If so: [Task]

        Not on the board but taking up time: [Work]
    - title: "Five-minute huddle for shops, kitchens, and crews"
      text: |
        [LOCATION] HUDDLE, [Day], before we open

        Yesterday in one line: [How it went]
        Today: [n] bookings, busiest from [Time] to [Time]
        Who's where: [Name] on [Area], [Name] on [Area]
        Running low or broken: [Item]
        Look out for: [Delivery, VIP, weather]
        Stay safe: [One reminder]
        Shout-out: [Name], for [reason]
        Any questions before we start?
  written:
    - title: "Slack or Teams standup (written)"
      text: |
        Good morning. Please add your update to this thread by [Time].

        Done: [What you finished]
        Today: [Your main job]
        Stuck: [Problem, and tag who can help], or "all clear"

        If somebody tags you, please reply by [Time] so they aren't waiting all day.
    - title: "Standup across time zones"
      text: |
        HANDOVER, [Name], [Your city], end of my [Day]

        I finished: [Result], [Link]
        I left this halfway: [Task]. The next step is [Step].
        Please could [Name] pick up: [Task]
        Don't touch yet: [Thing], because [reason]
        I need an answer from [Name] before [Time, their time zone]: [Question]
        I'm back online at: [Time, their time zone]
    - title: "Personal standup notes (30 seconds to prepare)"
      text: |
        Before standup, I'll fill in:

        Yesterday I got [Result] over the line.
        Today I'll finish [Task]. If I only do one thing, it's this.
        I'm waiting on [Name] for [Item]. / Nothing in my way.
        The team should know that [Change that affects others].
  teams:
    - title: "Software team standup"
      text: |
        [TEAM] STANDUP, [Date], sprint day [n] of [n]
        Sprint goal: [Goal]   Will we make it? yes / not sure / no

        Waiting for review: [Change], open for [n] days, reviewer [Name]
        In testing: [Feature]
        Problems on the live site since yesterday: [Problem or none]
        Releasing today: [What], at [Time], by [Name]
        On call: [Name]

        Each person: What will you do today to get us closer to the sprint goal?
        New work that sneaked in: [Task]. Keep or push back?
    - title: "Sales team standup"
      text: |
        SALES HUDDLE, [Date]

        Yesterday: [n] calls, [n] meetings booked, [Amount] won
        Month so far: [Amount] of [Amount]

        Each person:
        - The deal I'm moving today: [Company], next step [Step]
        - A new lead I haven't called yet: [Name]
        - Something a customer said that others should hear: "[Quote]"

        Deals quiet for more than [n] days: [Company], owner [Name]
        Help needed on a quote or question: [Topic]
    - title: "Customer support standup"
      text: |
        SUPPORT STANDUP, [Date]

        Open conversations: [n]   Oldest: [n] hours
        Known problem today: [Problem]. What we're telling people: "[Reply]"
        More than usual about: [Topic]
        Needs a second pair of eyes: [Customer], [Issue], [Name]
        Promised a reply today: [Customer], by [Time], [Name]
        On chat: [Name], [Hours]. On email: [Name], [Hours].
  weekly:
    - title: "Monday kickoff and Friday wrap-up"
      text: |
        MONDAY (10 minutes)
        - The goal for this week: [Goal]
        - Each person: the main thing I'll finish by Friday
        - Days off and deadlines: [List]
        - What could trip us up: [Risk]

        FRIDAY (10 minutes)
        - Did we reach the goal? yes / partly / no
        - Each person: something I'm glad I finished
        - What will we carry over: [Task]
        - One small thing to do differently next week: [Change]
faqs:
  - q: "How long should a daily standup be?"
    a: "Keep it to 15 minutes or less. The Scrum Guide sets 15 minutes for its version, the Daily Scrum, and it's a good limit for any team. With four people you might finish in six. If you often run over, look for the conversation that belongs to two people and let them have it afterward."
  - q: "What are the 3 standup questions?"
    a: "The classic questions are \"What did I do yesterday?\", \"What will I do today?\", and \"What's in my way?\" They're an easy place to start. The Scrum Guide dropped them in 2020, so teams that use Scrum can pick any format that helps them move toward the goal."
  - q: "What time of day is best for a standup?"
    a: "Early in the day is popular because people can act on what they hear. Choose a time when everybody has started but nobody is deep in work yet. For teams spread across time zones, a written update at the end of each person's day often works better than a call that's midnight for someone."
  - q: "Should managers attend the daily standup?"
    a: "They can, as long as people keep talking to each other. If everyone faces the manager and lists what they did, it has turned into a report. A manager who mostly listens, then asks \"what can I clear out of your way?\", is usually very welcome."
  - q: "Can Morning Telos run our standup?"
    a: "Telos can prepare the summary each weekday from your task board, with what moved and what's blocked, and it can answer questions in Slack. The conversation is still yours to have. If your team is three people in one room, you may only need the classic agenda and a clock."
---

> **Short answer:** A daily standup is a team check-in of 15 minutes or less. Each person shares what they finished, what they'll do today, and what's in their way. In Slack it can be as short as "Done: login page. Today: password reset. Stuck: need the test account from Omar."

At 9:20 on a good day, a team spends ten minutes together and somebody says, "I had that same problem, I'll show you after." At 9:20 on a bad day, seven people take turns reading their calendars. The people are the same, and the format makes most of the difference.

Below are 10 daily standup templates, for meetings, for chat, and for teams that work far apart. You'll also find questions to use when the usual ones have gone stale.

We'll use a made-up team of seven who build booking software for dog groomers. They've tried the standup in most of its forms, including a brief and chilly one in the parking lot.

## What Is a Daily Standup?

**A daily standup is a short team meeting, held at the same time each day, where people share progress and ask for help.** The name comes from standing up during it, because nobody wants to stand for an hour.

It's best known from Scrum, a way of running software projects in short rounds called sprints. The [Scrum Guide](https://scrumguides.org/scrum-guide.html) calls it the Daily Scrum and sets it at 15 minutes. These days you'll find standups in shops, kitchens, and sales teams too.

Do you need one? If your team's work rarely overlaps, probably not every day. Two a week, or the Monday and Friday template below, could be enough.

## Daily Standup Templates

There are 10 to choose from. Try one for two weeks before you judge it, since any new format feels awkward for the first few days.

### Standup meeting agendas

The classic goes person by person. Walk-the-board goes task by task, which suits teams that share work, because it stops people from feeling they must prove they were busy.

[[TPL meetings]]

### Written and remote standups

A written standup lets people answer when it suits them. The risk is that everyone posts and nobody reads, which is why the first template asks for a reply when someone is tagged.

[[TPL written]]

[[PROMO]]

### Standup templates by team

Each of these swaps general questions for the two or three facts that team truly needs in the morning.

[[TPL teams]]

If your support standup is mostly a list of the same questions from customers, it may be time to give those a different home. [MagpieReply](https://magpiereply.com?utm_source=morningtelos&utm_medium=blog&utm_campaign=daily-standup-template) is an AI help desk that answers customers on chat, email, and WhatsApp from your own help content, checks each answer, and passes hard ones to your team. It charges by the number of AI conversations, so a very busy inbox will cost more.

### Weekly kickoff and wrap-up

[[TPL weekly]]

[[MANUAL]]

![Telos answers "What did I miss in #jobs on Slack yesterday?" with a table of who said what and what still needs an answer, in the Morning Telos app (example data)](/img/blog/shots/app-slack-recap.webp)

## Daily Standup Questions

"Any blockers?" is easy to answer with "nope", even when you've been stuck since Tuesday. A more specific question makes it easier to be honest.

| Instead of | You could ask |
|---|---|
| What did you do yesterday? | What's closer to finished than it was yesterday? |
| What will you do today? | If you finish one thing today, what will it be? |
| Any blockers? | What's taking longer than you expected? |
| Any blockers? | Who are you waiting for? |
| How's it going? | How sure are you that we'll make Friday, from 1 to 5? |
| Anything else? | What should someone else here know about? |

For the dog grooming team, "What's taking longer than you expected?" was the winner. It turned out two people had both been wrestling with the same calendar bug.

Tip: change one question at a time. If you replace them all at once, you won't know which one helped.

## Standup Best Practices

- **Start on time, even if someone's late.** Waiting teaches people that the time is only a suggestion.
- **Take turns hosting.** It keeps the meeting from belonging to one person, and quieter teammates often turn out to be great hosts.
- **Move long talks to the end.** When two people dig into a problem, say "let's do that right after", and write it down so it really happens.
- **Name a helper for each problem.** "I'm stuck" followed by silence is a lonely moment. "Rae will look at it with you at ten" fixes it.
- **Let people pass.** If nothing has changed, "same as yesterday, no trouble" is a fine update.

## Common Daily Standup Mistakes

- **Using it to check attendance.** People can tell, and the updates become a performance. If you need to talk about someone's work, do it privately.
- **Solving problems in front of everyone.** It feels useful to the two people talking, and the other five are thinking about their coffee.
- **Letting it grow.** Past about ten people, it's hard to stay under 15 minutes. Splitting into two groups usually helps.
- **Keeping it out of habit.** Once a quarter, ask the team if it still helps. They may want it shorter, less often, or in writing.

If you'd like a longer look at the week, our [weekly report templates](/blog/weekly-report-template/) are a good match, and [Slack automation](/blog/slack-automation/) can send the reminder for you.

[[OFFER]]

## Try One Tomorrow Morning

Pick a template, send it to your team today, and tell them it's a two-week trial. People are more open to a new routine when they know there's a date to talk about it.

If you'd like the summary written before anyone logs in, [start a free trial of Morning Telos](https://chat.morningtelos.com/#signup?utm_source=article&utm_medium=daily-standup-template). It runs for 14 days with no card, and the [engineering page](/solutions/engineering/) has a sample standup to look at. Here's to finishing in ten minutes.
