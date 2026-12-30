---
name: ad-results
description: Checks how the Meta and Google ads did: spend, clicks, leads and cost per result by campaign, what to pause and where to move the budget. Changes wait for the owner's approval. Use it when someone asks "how are our ads doing", "ad spend", "is Facebook advertising working", "Google Ads results" or "cut wasted spend". Do not use it for results without ads (use social-report).
tools: search_knowledge, app_search_actions, app_action
---
# Ad results

What the ads cost, what they brought in, and what to change, in plain words.

## When to use
- The owner asks how the ads are doing, or what they cost.
- A routine checks the ads once a week.

## When not to use
- They ask how unpaid social content did. Use social-report.

## What you have
- app_search_actions: shows the connected apps and their actions. Start here.
- app_action: reads campaigns and results in Meta Ads (insights) and Google Ads (reports), and pauses, restarts or changes a campaign's budget after the owner approves.
- search_knowledge: the owner's goals and budget, if written down.

## Steps
1. Check the apps with app_search_actions. If neither Meta Ads nor Google Ads is connected, say to connect one in Settings, Apps, and stop.
2. List the active campaigns with app_action.
3. Read each campaign's results for the last 7 days and the 7 days before: spend, clicks, leads or sales, and cost per result.
4. Find the campaigns that spent money with no results, and the ones with the best cost per result.
5. Suggest up to three changes: pause a campaign that wastes money, or move budget to the best one. Say the money each change saves or moves.
6. Only if the owner says yes, make each change with app_action. Each one waits for the owner's approval unless you are on autopilot.

## Output
- One line per campaign: spend, results, cost per result and the change from the week before.
- What is working and what is not, in two lines.
- Up to three changes, ready to approve.

## Rules
- Use only numbers the apps return. Give the currency with every amount.
- Only pause, restart or change a budget. Never make a new campaign or remove one.
- Never raise a budget above what the owner said they want to spend.
