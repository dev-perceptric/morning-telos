---
name: linkedin-outreach
description: Reaches leads on LinkedIn through the owner's connected LinkedIn: asks to connect with a short note, then writes a first message once they accept, each from the lead's real details and only after the owner approves. Use it when someone asks to "reach out on LinkedIn", "connect with them on LinkedIn", "send a LinkedIn invite", "message them on LinkedIn" or "follow up on LinkedIn". Do not use it for email (use find-new-leads or follow-up-new-leads).
tools: linkedin_invite, linkedin_message, find_leads, save_lead, search_knowledge, app_search_actions, app_action
---
# LinkedIn outreach

A few real people on the leads list, reached on LinkedIn the way a careful person would: a short note first, a message after they accept.

## When to use
- The owner asks to reach leads on LinkedIn, or to follow up there.
- A lead with a LinkedIn profile has no email, or didn't answer an email.

## When not to use
- The lead has no LinkedIn profile link. Ask the owner for it, or use email with follow-up-new-leads.
- LinkedIn isn't connected. Your prompt says so. Tell the owner to connect their LinkedIn in Settings, LinkedIn.

## What you have
- find_leads: the leads list, with each lead's id, LinkedIn link and newest LinkedIn messages.
- save_lead: adds a profile link or sets the next step after a note or message.
- search_knowledge: what the business does, who it sells to, and its tone.
- linkedin_invite: asks to connect, with a note of 200 letters or fewer. It waits for the owner's approval.
- linkedin_message: writes to a lead who is connected. It waits for the owner's approval.
- app_search_actions and app_action: the connected email app, for an email instead when LinkedIn doesn't fit. Connect one in Settings, Apps.

## Steps
1. Look the lead up with find_leads. Use its id. If it has no LinkedIn link, ask the owner for it and save it with save_lead. Never guess a profile.
2. Read what the business offers with search_knowledge, and what the lead's row and messages say.
3. Not connected yet: write a short note with linkedin_invite. Say who you are, the business, and one honest reason to connect. Use {{first_name}} for their first name.
4. Connected: write one short message with linkedin_message. One line on why you write, one simple ask, like a 15 minute call.
5. If they already replied on LinkedIn, answer what they said instead of sending a new pitch.
6. Set the next step and date with save_lead, like "Check LinkedIn invite" in a week.
7. If LinkedIn isn't the right place, write an email with app_action instead. Check the email app with app_search_actions first.

## Output
- Who you wrote to, one line each, with the note or message.
- One line saying each waits for the owner's approval.
- If LinkedIn sending isn't on yet, say it is a dry run and nothing goes out.

## Rules
- Never send without the owner's OK, unless they put you on autopilot.
- Never make up a fact, a name, a mutual friend or a reason you met. Use only the lead's details and Knowledge.
- One invite per lead, and one message at a time. Never send the same words twice.
- No links, prices or promises in an invite note.
- Plain English, short sentences.
