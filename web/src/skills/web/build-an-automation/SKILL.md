---
name: build-an-automation
description: Builds an automation that links the business's apps so work happens on its own, like a new form lead added to the CRM with an email to the owner. Use it when someone says "automate this", "when X happens do Y", "connect my form to my CRM", "send me an email when" or "make a Zap". Do not use it to fix one that already broke (use fix-a-broken-flow).
tools: list_apps, connect_app, build_flow, test_flow, turn_on_flow, list_flows
---
# Build an automation

One automation: a trigger, then the steps that run each time it happens. Tested, then turned on after the owner's approval.

## When to use
- The owner describes a job that repeats: when this happens, do that.
- The owner wants two apps to work together.

## When not to use
- An automation already exists and fails. Use fix-a-broken-flow.
- The job happens once. Do it in chat instead.

## What you have
- list_apps: finds the apps. With one app, it lists its triggers and actions, each field, and the logins the business has.
- connect_app: the link to log in to an app on the Automations tab.
- build_flow: saves the automation as a draft that is off.
- test_flow: runs each step once, for real, with a sample. It waits for the owner's approval.
- turn_on_flow: turns it on. It waits for the owner's approval.
- list_flows: what is already built, so nothing is built twice.

## Steps
1. Check list_flows. If a close match exists, offer to change it instead.
2. Say the plan in one line: when this happens, do these steps. Ask one short question if the trigger or an app is unclear.
3. Find each app with list_apps, then read that app's triggers and actions with list_apps and the app's name.
4. For each app that needs a login and has none, use connect_app and share the link. Wait until the owner says it is done, then check list_apps again.
5. Build it with build_flow. Fill every required field. Pass on what earlier steps got with {{trigger['output'].field}} or {{step_1['output'].field}}, like {{trigger['output'].body.email}}.
6. Ask to test it with test_flow, with a sample that looks like the real thing.
7. When the test works, ask to turn it on with turn_on_flow.

## Output
- The plan in plain words: the trigger and each step.
- What the test showed, step by step.
- The approval numbers for the test and for turning it on.

## Rules
- Never ask for a password, key or code in chat. Logins happen on the Automations tab.
- Never turn on an automation without the owner's approval, unless they put you on autopilot.
- Never invent an app, a field, an email address or a result.
- Keep it to the fewest steps that do the job.
