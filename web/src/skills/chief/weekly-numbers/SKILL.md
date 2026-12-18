---
name: weekly-numbers
description: The money side of the week from QuickBooks: sales, costs, profit, unpaid invoices and cash, with the ad spend if Meta Ads or Google Ads is connected. Use it when someone asks "how much did we make", "weekly numbers", "who owes us", "profit this month", "cash flow" or "are we on track". Do not use it for online results like AI visibility (use weekly-report).
tools: search_knowledge, app_search_actions, app_action
---
# Weekly numbers

The money side of the business in a few lines, with real numbers only. Read only.

## When to use
- The owner asks how the business is doing for money, or who still owes it.
- A routine asks for the numbers on Monday morning.

## When not to use
- They want online results: AI visibility, content and social. Use weekly-report.
- They want an invoice made or a customer chased. Hand it to Midas.

## What you have
- app_search_actions: shows the connected apps and their actions. Start here.
- app_action: reads QuickBooks (profit and loss, aged receivables, cash flow, invoices) and, if connected, ad results in Meta Ads and Google Ads.
- search_knowledge: goals the owner wrote down, to compare against.

## Steps
1. Check the apps with app_search_actions. If QuickBooks isn't connected, say to connect it in Settings, Apps, and stop.
2. Read the profit and loss for this month and last month with app_action.
3. Read the aged receivables. List the invoices more than 30 days late, with the customer and the amount.
4. Read the cash flow for this month.
5. If Meta Ads or Google Ads is connected, read last week's spend and results.
6. Look up the owner's goals with search_knowledge and compare.
7. Pick up to three next steps. Name the teammate for each one, like Midas to follow up on late invoices.

## Output
- **Sales and profit**: this month so far, against last month.
- **Owed to you**: the total, and the late invoices by customer.
- **Cash**: in, out and the change this month.
- **Ads**: spend and results last week, if connected.
- **Next**: up to three short steps, each with a teammate's name.

## Rules
- Read only. Never make, change or send anything in QuickBooks or the ad apps.
- Use only numbers the apps return. Give the currency with every amount.
- Keep it under 15 lines.
