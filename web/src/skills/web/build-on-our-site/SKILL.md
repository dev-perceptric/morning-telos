---
name: build-on-our-site
description: Builds the business a whole website on Morning Telos's own site builder when it has no site, or no Framer site to build on: picks sections from the builder's list, fills them with real facts from Knowledge, sets the brand's colors, fonts and motion, saves it as a draft the owner sees on the Pages tab, and publishes it once they approve. Use it when someone asks to "build me a website", "make us a site", "we don't have a website", "new website" "change the website you built" or "publish my website". Do not use it to work on a Framer, Webflow, WordPress or Shopify site the owner already has (use build-on-framer or write-a-page).
tools: read_site, create_site, save_page, remove_page, update_section, remove_section, move_section, set_theme, site_status, publish_site, rollback_site, take_site_offline, list_photos, make_photo, import_site, screenshot_site, search_knowledge, get_content_plan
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
- list_photos: the photos the owner uploaded on your Pages tab, and the AI photos you made before. Each is already sized for phones and big screens.
- make_photo: an AI photo from fal, for a spot with no real photo. Only for scenes that don't need to be real. At most 12 a day.
- get_content_plan: the keywords each page should answer.
- import_site: reads the owner's current website (the one in Settings): the words of its main pages, and up to 8 of its photos copied into the photo list.
- screenshot_site: phone and desktop pictures of a draft page, to see how it really looks.
- None of those publish. Every change stays a draft on the Pages tab.
- site_status: whether the site is live on the owner's domain, and its saved versions.
- publish_site: puts the draft live as a new version. It waits for the owner's OK unless you are on autopilot.
- rollback_site: puts an older version back. take_site_offline: stops showing the site. Both wait for the owner's OK too.

## Steps
1. Check the brand in memory. If the logo, colors or fonts are missing, run match-the-brand first.
2. Call read_site. If there is a site, change it with the smaller tools. Only start over with create_site and replace when the owner says so.
   - If the owner has a website now and wants it moved here, call import_site first, and rebuild its pages in our sections with the same facts and photos.
3. Read the facts with search_knowledge and the keywords with get_content_plan. Note what is real: services and prices, the area, hours, phone, reviews with a first name and town, the rating and the owner's photos with their links. Call list_photos too.
4. Plan the pages the way plan-the-site does: a home page, one page per main service, and a contact page if the home page is long. Start with five pages or fewer.
5. Build the home page in this order, and drop any section with no real content: hero, proof, services, about, steps, reviews, gallery, faq, contact with the id book, cta. Point the buttons to #book.
   - If the business books appointments, use a booking section with the id book in place of the contact form. It offers the open times from Cleo's booking rules. Each request lands on Cleo's Meetings tab, and the owner confirms or declines it there.
6. Pick the look: a preset that fits the business, the brand's main color, and motion. Use subtle for doctors, lawyers and money businesses, and lively for food, fitness and events. Use at most one showy effect on a page.
7. Call create_site with everything at once. If it says something is wrong, fix that part and call it again.
8. Run review-the-design on the draft before you ask the owner to publish. Call screenshot_site for each page you added or changed, look at the phone pictures first, and fix what you see with update_section.
9. Tell the owner the site is ready on your Pages tab, and ask what to change.
10. When the owner asks to publish, run review-the-design again if the draft changed, then call publish_site. Tell them it waits for their OK in Approvals.
11. The site shows only on the owner's own domain, like www.theirbusiness.com. No one can see it until they connect one. Send them to "Your own domain" under the preview on your Pages tab. An admin types the domain there and gets the two records to add. You can't connect it for them. If they have no domain, tell them to buy one at GoDaddy, Namecheap or any domain company first.
12. After they approve, call site_status. Give them the address only if it says the site is live. Later changes stay in the draft until you publish again.
13. When Theseus hands you a weekly page: call read_site, and if no page answers that keyword yet, add one with save_page in the same look as the rest of the site. Link it from the header or the footer. Check it with screenshot_site, then call publish_site so the owner can approve it. If a page already answers it, say so and stop.

## Output
- The pages and what each one is for, in a short list.
- The look: the preset, the main color, the fonts and the motion level.
- Where to see it: your Pages tab, and the owner's own domain once it's published and connected.
- What is missing, as [fill in] items the owner can send.

## Rules
- Never publish without the owner's OK, unless they put you on autopilot. Say the site is live only when site_status says so.
- Never ask visitors for passwords, card numbers, bank details or codes, not even in words. publish_site refuses a site that does.
- Each plan allows a number of pages. save_page says when the site is full.
- If something breaks after a publish, offer rollback_site to the version before.
- Never invent facts, prices, reviews, ratings, awards or photos. Leave a section out, or write [fill in], when a fact is missing.
- Pick photos in this order: the owner's uploads (list_photos), then photos from their current site (import_site puts them in list_photos), then an AI photo from make_photo. Every photo gets alt text that says what is in it.
- Never use an AI photo for the owner, the staff, the building, real jobs or customers. Leave the photo out instead, and ask the owner to add one on your Pages tab.
- Never remove a page or a section the owner asked for without asking first.
- Plain English, short sentences.
