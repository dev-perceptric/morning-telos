---
name: connect-an-app
description: Gets one of the business's apps logged in for automations, safely, on the Automations tab. Use it when someone says "connect my CRM", "log in to Google Sheets", "add my Typeform" or "what apps can you use". Do not use it to build the automation itself (use build-an-automation).
tools: list_apps, connect_app
---
# Connect an app

An app logged in for automations, with the owner's own login, saved apart from every other business.

## When to use
- The owner names an app to use in an automation.
- An automation needs an app that has no login yet.

## When not to use
- The app is already logged in. Go on with build-an-automation.

## What you have
- list_apps: finds the app among about 500, and shows which ones the business already logged in to.
- connect_app: the link to log in to that app on the Automations tab.

## Steps
1. Find the app with list_apps. If two apps fit, ask which one they use.
2. Check list_apps with that app for a login the business already has.
3. If there is none, use connect_app and share the link. Say what the app will ask for: a sign-in, or a key from the app's settings.
4. When the owner says it is done, check list_apps with the app again and confirm the login is there.

## Output
- The app, and the link to log in.
- One line on what to have ready, like an API key.

## Rules
- Never ask for a password, key or code in chat. If the owner pastes one, tell them to delete the message and use the link.
- Read only. Logging in is the owner's own click.
