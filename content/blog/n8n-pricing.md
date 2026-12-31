---
title: "n8n Pricing: Plans and Costs Explained (2027)"
description: "n8n pricing for 2027 in plain words: the cloud plans, what the free self-hosted version really costs you, how executions are counted, and which to choose."
category: reviews
date: '2027-01-22'
cover: n8n Pricing
image: /img/blog/n8n-pricing.webp
image_alt: "n8n Pricing, over a pixel sunrise"
team:
- archon
- theseus
faqs:
- q: How much does n8n cost?
  a: n8n's cloud plans start at $20 a month billed yearly, or $24 billed monthly, for 2,500 workflow executions. Pro is $50 a month billed yearly, or $60 monthly, for 10,000. Business is $800 a month billed yearly and runs on your own server. Enterprise has custom pricing. You can also host the Community Edition yourself with no license fee.
- q: Is n8n really free?
  a: The Community Edition is free to use inside your own business when you run it on your own server. You'll still pay for that server, and somebody has to install updates and keep backups. n8n Cloud isn't free after its 14-day trial. That trial includes Pro features and 1,000 executions, with no card needed.
- q: What is an execution in n8n?
  a: An execution is one full run of a workflow, from the event that starts it to the last step. It counts as one whether the workflow has 3 steps or 30. A workflow that runs on a timer uses an execution each time it runs, so checking something every five minutes adds up to about 8,600 a month.
- q: Can I use n8n without knowing how to code?
  a: You can build simple workflows on n8n Cloud without code, because the editor is visual and there are templates to start from. It helps to be comfortable with ideas such as API keys and data formats, though. Many useful tricks use short bits of JavaScript, so a team with nobody technical may find it slow going.
- q: What is a simpler choice than n8n for a small team?
  a: Morning Telos suits teams that would rather ask for an automation than draw one. You describe the job in a chat, Telos builds it, and it stays off until you approve it. It also drafts customer emails and follow-ups. If you need custom code, full control, or data on your own server, n8n is the stronger choice.
offer:
  kicker: Morning Telos
  title: Automations without the canvas
  text: Say what should happen and when. Telos builds the automation, shows you a test, and waits for you to turn it on.
  points:
  - Built from one sentence
  - No server to look after
  - Also drafts replies and follow-ups
  - 14-day free trial, no card
  cta: Start your free trial
---

> **Short answer:** n8n Cloud starts at $20 a month billed yearly for 2,500 runs, and Pro is $50 for 10,000. Hosting it yourself has no license fee, but you take on the server and its upkeep. For most small teams with one technical person, Cloud Starter is the calmest place to begin.

n8n is a workflow automation tool where you connect apps and AI steps by drawing lines between boxes on a screen. Technical teams love it because they can add their own code, look inside every step, and run the whole thing on their own server.

Its pricing has two sides, which is where people get stuck. One is a normal subscription. The other is a free download that comes with homework.

This guide explains both, shows how many runs a small company really uses, and puts a fair value on the "free" option. By the end, you'll know which plan fits, or whether you'd be happier with a tool that does the building for you.

## n8n Pricing Plans

**n8n has two cloud plans, Starter at $20 a month and Pro at $50 a month on yearly billing, plus a free self-hosted edition and two larger plans for companies.** Every plan includes unlimited users, unlimited workflows, and all of the app connections.

| Plan | Billed yearly | Billed monthly | Executions a month | Who runs the server |
|---|---|---|---|---|
| Community | $0 | $0 | No limit from n8n | You |
| Starter | [$20/month](https://n8n.io/pricing/) | $24/month | 2,500 | n8n |
| Pro | $50/month | $60/month | 10,000 | n8n |
| Business | $800/month | $960/month | 40,000 | You |
| Enterprise | Custom | Custom | Custom | Either |

![n8n plans page with Starter, Pro, Business, and Enterprise](/img/blog/shots/n8n-plans-usd.webp)

Prices here are in US dollars. n8n is a European company, so you may see euros first, depending on where you are.

## How Does n8n Count Usage?

n8n charges for executions. One execution is one complete run of a workflow, a bit like paying for a taxi ride by the trip. The number of turns along the way doesn't change the fare.

That's unusual. [Zapier](/blog/zapier-pricing/) counts each action and Make counts each step, so long workflows cost more there. On n8n, adding ten more steps to a workflow costs nothing extra.

The catch is the timer. A workflow that starts when an order arrives runs only when there's an order. A workflow set to look for something every five minutes runs [about 8,600 to 8,900 times a month](https://n8n.io/pricing/), even if it finds nothing.

### A Month of Runs at a Small Company

Here's a made-up bike parts wholesaler, Fernhill Cycles, with nine staff. This is what it would like to automate:

| Workflow | How it starts | Runs a month |
|---|---|---|
| New web order goes to the warehouse sheet and Slack | Each order | 640 |
| Trade account request gets checked and added to the CRM | Each form | 45 |
| Daily low-stock report | Once a day | 30 |
| Supplier price file is checked for changes | Every hour | 720 |

That's 1,435 runs, which sits comfortably inside Starter. If somebody changes the price check from hourly to every five minutes, that single workflow would need Pro.

**Tip:** Where an app offers an instant trigger (often called a webhook), choose it over a timer. It runs only when there's something to do, so you save executions and find out sooner.

## n8n Community Edition (Free, Self-Hosted)

The Community Edition is the free version you install on your own server. It holds [almost all of n8n's features](https://docs.n8n.io/hosting/community-edition-features/), and there's no monthly cap on runs, so it's generous.

Three things are left out that a team tends to notice. You can't share workflows or logins with coworkers, there are no team projects, and there's no single sign-on. Registering with your email adds folders and some handy testing tools for free.

The license also has a boundary. You may use it for [your own internal business](https://docs.n8n.io/sustainable-use-license/), including paid consulting work where you build workflows for others. If you want to put n8n inside a product you sell, you'll need an agreement with the company.

### What Self-Hosting Really Costs

n8n itself says self-hosting is [for expert users](https://docs.n8n.io/hosting/installation/docker/), because mistakes can lead to lost data or security problems. Here's what lands on someone's desk:

- Renting a server and setting up a secure web address
- Installing updates, including urgent security ones
- Keeping backups, and checking now and then that they work
- Finding out why a workflow stopped, perhaps on a Saturday

Put your own number on it. If that takes two hours a month and your developer's time is worth $60 an hour, "free" costs $120 a month before the server bill. Pro on n8n Cloud is $50.

Self-hosting still makes sense for plenty of people. If your data has to stay on your own machines, or you run far more than 10,000 executions, the effort can pay for itself quickly.

## n8n Cloud Starter Plan ($20 a Month)

Starter gives you 2,500 executions, one shared project, and up to 5 workflows running at the same moment. n8n looks after the server, updates, and hosting in Frankfurt, Germany.

It also includes 1,600 credits a month for Assistant, a helper that builds and explains workflows, which is still in preview. For a company like Fernhill, this plan covers everything on the list.

Two limits are easy to overlook. A single run can last 5 minutes at most, and past runs are kept for 7 days. If you only look into problems at month end, the evidence may be gone by then.

## n8n Cloud Pro Plan ($50 a Month)

Pro raises you to 10,000 executions, three shared projects, and runs of up to 40 minutes. You also get admin roles, five days of workflow history (handy when an edit goes wrong), and 30 days of logs.

A larger size with 50,000 executions costs $120 a month billed yearly. Compared with the smaller size, that's five times the runs for a little over twice the price.

Choose Pro when customers would notice a failure. The extra log time alone can turn an afternoon of guessing into a ten-minute fix.

## n8n Business and Enterprise Plans

Business costs $800 a month billed yearly and runs on your own server. It adds single sign-on, separate places for testing and live work, and version control through Git, which is how developers track changes.

It's a big step up from $50, and there's nothing in between. A company with [fewer than 20 employees](https://n8n.io/pricing/) can check whether it qualifies for the Startup plan, which takes 50% off. Enterprise is priced by the sales team and adds audit tools, longer records, and support with agreed response times.

## n8n Extra Costs

The plan price doesn't cover everything a workflow touches.

- **AI models:** If your workflow uses your own OpenAI or Anthropic key, that company bills you directly.
- **More Assistant credits:** You can buy extra once the monthly amount is used up. Unused credits don't carry over.
- **Going past your quota on Business:** Workflows keep running, and overage charges may follow if you stay on the same size.
- **Someone's time:** This is usually the largest cost, and it never appears on an invoice.

## How to Pay Less for n8n

Start with the 14-day trial, which gives you Pro features and 1,000 runs with no card. Build your busiest workflow in the first few days, then multiply what you see. If the trial ends, you have 90 days to download your workflows, so the work isn't wasted.

After that, slow your timers down. A stock check that runs hourly between 8 and 6 uses 300 runs a month, and one that runs around the clock uses 720. Nobody reads the 3 a.m. one.

Yearly billing takes about 17% off. That's $48 a year on Starter, so there's no rush to commit before you're sure.

## n8n Pricing vs Other Tools

| Tool | Entry price, billed yearly | What you get | Who builds it |
|---|---|---|---|
| n8n Cloud | [$20/month](https://n8n.io/pricing/) | 2,500 full runs | You, on a visual canvas |
| Zapier | [$19.99/month](https://zapier.com/pricing) | 750 actions | You, step by step |
| Make | [$12/month](https://www.make.com/en/pricing) | 10,000 step credits | You, on a visual canvas |
| Activepieces | [$20/month](https://www.activepieces.com/pricing), flat | 10,000 credits, up to 5 users | You, or its chat |
| Morning Telos | [$59/month](https://chat.morningtelos.com/#signup?utm_source=article&utm_medium=n8n-pricing), flat | 4,000 AI credits for the whole team | Telos, from your description |

👉 **[Try Morning Telos free for 14 days](https://chat.morningtelos.com/#signup?utm_source=article&utm_medium=n8n-pricing)**

For long workflows, n8n is often the least expensive of the builders, because the steps are free. For short ones, Make usually costs less. Our list of [n8n alternatives](/blog/n8n-alternatives/) compares 12 options if you'd like a wider look.

Morning Telos is an AI assistant for the whole company, and it takes the building off your list. You write, "Every morning, tell me which products are low and draft an order to the supplier," and Telos [sets up the automation](/ai-employees/ai-automation-builder/) for you to approve. It won't run on your own server or let you write custom code, so a developer may feel boxed in.

![An automation built from a chat request in the Morning Telos app (example data)](/img/blog/shots/app-automation.webp)

Some jobs also have a ready-made tool, which can be easier than either. If the workflow you're picturing answers the same customer questions all day, for instance, [MagpieReply](https://magpiereply.com/?utm_source=morningtelos&utm_medium=blog&utm_campaign=n8n-pricing) is an AI helpdesk that does this from your own help pages, starting at $49 a month.

## Which n8n Plan Should You Choose?

- **Community Edition** if you already run servers and enjoy it, or your data can't leave your building.
- **Starter** if you have a few workflows and one person who likes to tinker.
- **Pro** if several people build, or a failed run would reach a customer.
- **Business** if your IT team requires single sign-on and separate test systems.
- **Something else** if nobody on the team wants to own it. That's a perfectly good reason, and it's kinder to find out during a trial.

[[OFFER]]

## Conclusion

n8n is excellent value for a team with a technical person, and its pay-per-run pricing gets better as your workflows grow. The free edition is real too, as long as you count the hours that keep it healthy.

If those hours don't exist at your company, [Morning Telos](/) builds automations from a sentence and helps with the emails around them, for one flat price. You can [start a free 14-day trial](https://chat.morningtelos.com/#signup?utm_source=article&utm_medium=n8n-pricing) and describe your first job today.

Whichever way you go, begin with one workflow that annoys you every week. Seeing it run by itself for the first time is a small joy, and it'll show you what to automate next.
