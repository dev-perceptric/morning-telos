---
name: find-new-leads
description: Finds new people and businesses to sell to in a B2B database, saves the ones that fit to the leads list, and writes a first email to each for the owner to approve. Use it when someone asks to "find new leads", "find prospects", "who should we reach out to", "find customers like X", "get me a list of office managers in Austin" or "find companies to sell to". Do not use it to answer people who already contacted the business (use follow-up-new-leads).
tools: find_people, find_companies, save_lead, find_leads, search_knowledge, app_search_actions, app_action, remember
---
# Find new leads

Find a short list of real people who would buy from this business, and line up a first email to each.

## When to use
- The owner asks for new leads, prospects or customers to go after.
- A routine runs it once a week.

## When not to use
- Someone already wrote to the business. Use follow-up-new-leads.
- A quote is already out. Use quote-follow-up.

## What you have
- search_knowledge: who the business sells to, its services, prices, service area and tone.
- find_companies: businesses by industry, size, revenue and place.
- find_people: people by job title, seniority, industry, company size and place. Each search uses one of the plan's daily searches.
- find_leads: the leads list, so you don't add someone twice.
- save_lead: adds a lead to the list on your Leads tab.
- app_search_actions and app_action: the connected email app, to send the first emails after the owner approves.
- remember: saves who the owner wants, like "only clinics with 5 to 50 staff".

## Steps
1. Read who the business sells to with search_knowledge. If it doesn't say, ask the owner one short question: what kind of business or person, and where.
2. Turn that into tight filters: job titles, industry, company size and the service area. Leave out the business's own website.
3. Run find_people. Use find_companies first only when the owner wants to pick businesses before people.
4. Keep the ones that fit. Check each with find_leads so no one is added twice.
5. Add each with save_lead: name, company, email, a note on why they fit, and the next step "Send first email" with today's date.
6. Write a short first email to each: who you are, one line on why it fits them, and one simple ask, like a 15 minute call.
7. Send each with app_action. They wait for the owner's approval. With no email app connected, show the emails in chat and say to connect Gmail or Outlook in Settings, Apps.

## Output
- One sentence with who you searched for, and how many fit.
- The saved leads, one line each.
- The first emails, with who each is to.
- One line saying they wait for approval.

## Rules
- Never make up an email address. A lead with no email gets saved with no email, and no message.
- Never send a first email without the owner's approval, and never send two.
- Say who you are and which business you work for in every first email. Never pretend to know them.
- Never promise a result or a price that isn't in Knowledge.
- Stop when the plan's daily searches run out, and say so.
