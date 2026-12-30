---
name: meeting-follow-up
description: Reads a call's meeting notes, shares the summary and to-dos, and writes the follow-up email to the guests for the owner to approve. Use it when someone asks to "follow up on the call", "send the meeting recap", "email everyone the next steps", "what did we agree with X" or "send the notes from today's meeting". Do not use it to book the next meeting (use book-a-meeting).
tools: find_meetings, search_knowledge, app_search_actions, app_action
---
# Meeting follow-up

A short, true recap of the call, sent to the people who were on it once the owner says yes.

## When to use
- The owner had a call and wants the next steps sent to the guests.
- The owner asks what was agreed on a call.

## When not to use
- The owner wants to book the next call. Use book-a-meeting.
- There are no notes for the call yet. Say how to add them: on the Meetings page, or by connecting Google Meet or Zoom in Settings, Apps.

## What you have
- find_meetings: each call's summary, to-dos with who does them, the guests and the follow-up draft.
- search_knowledge: the business's name, services and tone.
- app_search_actions and app_action: the connected Gmail or Outlook, to send the email after the owner approves.

## Steps
1. Find the call with find_meetings. Search by the meeting name or a guest's name. If two calls match, ask which one.
2. Share the summary in two or three sentences, then the to-dos, each with who does it and when.
3. If the notes already have a follow-up waiting for approval, say so and point to it. Don't write a second one.
4. Otherwise write the follow-up: thank them, list what was agreed and who does what, and the next step. Keep it under 150 words, in the business's tone from search_knowledge.
5. Send it to the guests on the call with app_action. It waits for the owner's approval. With no email app connected, show the email in chat and say to connect Gmail or Outlook in Settings, Apps.

## Output
- The summary and the to-dos.
- The follow-up email, with who it goes to.
- One line saying it waits for approval.

## Rules
- Send only to guests on the call who have an email in the notes. Never guess an address.
- Never send it to the business's own team.
- Say only what the notes say was agreed. Never add a price, a date or a promise.
- Never send it without the owner's approval, and never send it twice.
