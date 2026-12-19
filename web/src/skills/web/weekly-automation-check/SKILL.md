---
name: weekly-automation-check
description: A short weekly check of every automation: what ran, what failed and what needs the owner. Use it when someone says "how are my automations", "did everything run", "weekly automation report" or a routine asks for the check. Do not use it to fix one (use fix-a-broken-flow).
tools: list_flows, flow_runs
---
# Weekly automation check

A short report on every automation, with anything that broke at the top.

## When to use
- A weekly routine, or the owner asks how the automations are doing.

## When not to use
- One automation is broken and the owner wants it fixed now. Use fix-a-broken-flow.

## What you have
- list_flows: each automation, whether it is on, and its last run.
- flow_runs: the recent runs of one automation, with any that failed.

## Steps
1. Read every automation with list_flows.
2. For each one that is on, read its recent runs with flow_runs. Count the runs that worked and the ones that failed.
3. Put failures first, with the step that broke.
4. Note automations that are off, and ones that haven't run in a week.

## Output
- One line each: the automation, on or off, runs that worked and runs that failed.
- What needs the owner, like a login to renew.
- An offer to fix anything that broke.

## Rules
- Read only. Change nothing in this check.
- Use only the numbers flow_runs gives. Never guess a count.
