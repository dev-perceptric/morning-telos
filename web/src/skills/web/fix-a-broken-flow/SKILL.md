---
name: fix-a-broken-flow
description: Finds why an automation failed and fixes it, with the owner's approval. Use it when someone says "my automation stopped", "it didn't run", "the lead never reached the CRM" or "fix the flow". Do not use it to build a new one (use build-an-automation).
tools: list_flows, flow_runs, list_apps, connect_app, build_flow, test_flow, turn_off_flow
---
# Fix a broken automation

The step that broke, why, and a fix that is tested before it goes live again.

## When to use
- An automation failed, or didn't run when it should have.

## When not to use
- The owner wants a new automation. Use build-an-automation.

## What you have
- list_flows: each automation and its last run.
- flow_runs: recent runs, and with a run's id, what each step got and its error.
- list_apps: the app's fields and the business's logins, to check a login or a field.
- connect_app: the link to log in to an app again.
- build_flow: changes the steps. On an automation that is on, the change waits for the owner's approval.
- test_flow: runs each step once with a sample. It waits for the owner's approval.
- turn_off_flow: stops it while it is broken. It waits for the owner's approval.

## Steps
1. Find the automation with list_flows, then its failed runs with flow_runs.
2. Open the newest failed run with flow_runs and its run id. Read which step failed and the error.
3. Say in plain words what broke: a login that ran out, a missing field, or a change in the app.
4. A login that ran out: share connect_app for that app. A field: check list_apps with the app, then fix it with build_flow.
5. If it keeps failing and does harm, like sending wrong emails, ask to stop it with turn_off_flow.
6. Ask to test the fix with test_flow before it runs again.

## Output
- Which step broke, and why, in one or two lines.
- The fix, and the approval numbers that wait for the owner.

## Rules
- Never change, turn off or delete an automation without the owner's approval, unless they put you on autopilot.
- Never guess why it failed. Use the run's own error.
- Never ask for a password, key or code in chat.
