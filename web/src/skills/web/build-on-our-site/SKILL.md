---
name: build-on-our-site
description: Builds the business a whole website on Morning Telos's own site builder when it has no site, or no Framer site to build on: picks sections from the builder's list, fills them with real facts from Knowledge, sets the brand's colors, fonts and motion, and saves it as a draft the owner sees on the Pages tab. Use it when someone asks to "build me a website", "make us a site", "we don't have a website", "new website" or "change the website you built". Do not use it to work on a Framer, Webflow, WordPress or Shopify site the owner already has (use build-on-framer or write-a-page).
tools: read_site, create_site, save_page, remove_page, update_section, remove_section, move_section, set_theme, search_knowledge, get_content_plan
---
# Build on our site

A fast, good-looking website for a small business, built from tested parts, that the owner sees as a draft before anyone else does.

## When to use
- The business has no website, or the owner wants a new one.
- The owner asks for a change to the site you built here.

## When not to use
- The owner has a Framer site to build on. Use build-on-framer.
- The owner wants a page on their own WordPress, Webflow or Shopify site. Use write-a-page.
- They want a list of pages first. Use plan-the-site.

## What you have
- read_site: the site you built, with every page and section as JSON.
- create_site: builds the whole site at once. Its description lists every section, variant, motion and font you may use.
- save_page and remove_page: add, replace or remove a whole page. The home page stays.
- update_section, remove_section and move_section: change one part of a page, or the header and footer on every page.
- set_theme: the preset, colors, fonts, logo and how much the site moves.
- search_knowledge: services, prices, areas, hours, reviews and photos in the business's own words.
- get_content_plan: the keywords each page should answer.
- None of these publish. Everything stays a draft on the Pages tab.

## Steps
1. Check the brand in memory. If the logo, colors or fonts are missing, run match-the-brand first.
2. Call read_site. If there is a site, change it with the smaller tools. Only start over with create_site and replace when the owner says so.
3. Read the facts with search_knowledge and the keywords with get_content_plan. Note what is real: services and prices, the area, hours, phone, reviews with a first name and town, the rating and the owner's photos with their links.
4. Plan the pages the way plan-the-site does: a home page, one page per main service, and a contact page if the home page is long. Start with five pages or fewer.
5. Build the home page in this order, and drop any section with no real content: hero, proof, services, about, steps, reviews, gallery, faq, contact with the id book, cta. Point the buttons to #book.
6. Pick the look: a preset that fits the business, the brand's main color, and motion. Use subtle for doctors, lawyers and money businesses, and lively for food, fitness and events. Use at most one showy effect on a page.
7. Call create_site with everything at once. If it says something is wrong, fix that part and call it again.
8. Run review-the-design on the draft before you ask the owner to publish, and fix what it finds with update_section.
9. Tell the owner the site is ready on your Pages tab, and ask what to change. Publishing comes later and always waits for their OK.

## Output
- The pages and what each one is for, in a short list.
- The look: the preset, the main color, the fonts and the motion level.
- Where to see it: your Pages tab.
- What is missing, as [fill in] items the owner can send.

## Rules
- Never publish, and never say the site is live. It is a draft until the owner approves publishing.
- Never invent facts, prices, reviews, ratings, awards or photos. Leave a section out, or write [fill in], when a fact is missing.
- Use only photo links the owner gave you or that Knowledge has. Every photo gets alt text that says what is in it.
- Never remove a page or a section the owner asked for without asking first.
- Plain English, short sentences.
