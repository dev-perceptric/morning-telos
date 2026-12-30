// More apps customers connect in one click, each through Composio's own app for it. Composio's API
// (GET /api/v3.1/toolkits and /api/v3.1/tools) was checked for every one on 2026-12-30: its slug, its OAuth 2 sign-in
// and what its actions are called. Their actions aren't listed by hand like the apps in catalog.ts, so kindOf
// (actions.ts) is stricter with them: a read must be one Composio marks as read-only, and moving money, sharing files
// and changing who has access are blocked. Left out: LinkedIn, Instagram and TikTok (Social accounts posts to those),
// apps for one person's own life, and developer tools that run code or open a database.
// Data only, shared with the browser.

import type { AppGroup } from "./catalog.ts";

export type MoreApp = {
  toolkit: string;
  name: string;
  group: AppGroup;
  blurb: string;
  /**
   * Automations keep using our Activepieces login for this app (its API key), which has triggers Composio's side
   * doesn't. Without it, an automation uses the connection from the Integrations page (kitFor in automations/apps.ts).
   */
  keyed?: true;
};

const more = (toolkit: string, name: string, group: AppGroup, blurb: string, o: { keyed?: true } = {}): MoreApp => ({ toolkit, name, group, blurb, ...o });
const keyed = { keyed: true } as const;

export const MORE: readonly MoreApp[] = [
  // Sales and customers
  more("attio", "Attio", "crm", "Look up people and deals, and keep records up to date.", keyed),
  more("zoho", "Zoho CRM", "crm", "Find leads, contacts and deals, and update them."),
  more("zoho_bigin", "Bigin by Zoho", "crm", "Follow small-team deals from first call to close."),
  more("dynamics365", "Dynamics 365", "crm", "Read accounts, leads and opportunities, and add updates."),
  more("highlevel_location", "HighLevel", "crm", "Work with contacts, conversations and opportunities."),
  more("capsule_crm", "Capsule CRM", "crm", "Keep contacts, tasks and opportunities current."),
  more("gong", "Gong", "crm", "Find calls and see what customers said on them."),
  more("servicem8", "ServiceM8", "crm", "Look up jobs, clients and notes."),
  more("blackbaud", "Blackbaud", "crm", "Look up gifts and memberships."),
  more("apaleo", "Apaleo", "crm", "Look up hotel rooms and properties."),
  // Chat and calls
  more("microsoft_teams", "Microsoft Teams", "chat", "Read channels and post the updates you approve."),
  more("discordbot", "Discord", "chat", "Read your server's channels and answer in them.", keyed),
  more("webex", "Webex", "chat", "Find messages and meetings, and post updates."),
  more("zoho_cliq", "Zoho Cliq", "chat", "Read channels and post updates to your team."),
  more("whatsapp", "WhatsApp Business", "chat", "Prepare replies and template messages for customers."),
  more("dialpad", "Dialpad", "chat", "Look up calls, contacts and texts."),
  more("aircall", "Aircall", "chat", "Look up calls, notes and who picked up.", keyed),
  // Customer support
  more("intercom", "Intercom", "support", "Read conversations and draft replies from your docs.", keyed),
  more("gorgias", "Gorgias", "support", "Answer store tickets with the order details in hand.", keyed),
  more("zoho_desk", "Zoho Desk", "support", "Read tickets, write replies and spot repeat questions."),
  more("zoho_salesiq", "Zoho SalesIQ", "support", "Read website chats and see who visited."),
  // Notes and files
  more("googledocs", "Google Docs", "files", "Read your docs and write new ones."),
  more("googleslides", "Google Slides", "files", "Read decks and prepare new slides."),
  more("one_drive", "OneDrive", "files", "Find files and read what's in them."),
  more("share_point", "SharePoint", "files", "Find team files, pages and lists."),
  more("excel", "Microsoft Excel", "files", "Read workbooks, add rows and build tables."),
  more("microsoft_word", "Microsoft Word", "files", "Read documents and write new drafts."),
  more("microsoft_powerpoint", "Microsoft PowerPoint", "files", "Read decks and prepare new ones."),
  more("onenote", "OneNote", "files", "Find notes and add new pages."),
  more("dropbox", "Dropbox", "files", "Find files and keep folders in order."),
  more("box", "Box", "files", "Search files and folders, and add new ones."),
  more("confluence", "Confluence", "files", "Answer from your wiki and keep pages current."),
  more("airtable", "Airtable", "files", "Read bases, add records and update them."),
  more("zoho_work_drive", "Zoho WorkDrive", "files", "Find team files and folders."),
  more("zoho_sheet", "Zoho Sheet", "files", "Read sheets and add rows."),
  more("boldsign", "BoldSign", "files", "See which documents still need a signature."),
  more("zoho_sign", "Zoho Sign", "files", "Track documents waiting for a signature."),
  // Projects and tasks
  more("clickup", "ClickUp", "projects", "Read tasks, add new ones and report on progress."),
  more("monday", "monday.com", "projects", "Read boards, update items and write status reports."),
  more("jira", "Jira", "projects", "Find issues, write new ones and sum up a sprint."),
  more("basecamp", "Basecamp", "projects", "Follow projects, to-dos and messages."),
  more("wrike", "Wrike", "projects", "Read projects and keep tasks moving."),
  more("todoist", "Todoist", "projects", "Add tasks and plan the day."),
  more("ticktick", "TickTick", "projects", "Add tasks and check what's due."),
  more("googletasks", "Google Tasks", "projects", "Keep your to-do lists current."),
  more("microsoft_planner", "Microsoft Planner", "projects", "Read plans and add tasks."),
  more("microsoft_todo", "Microsoft To Do", "projects", "Add tasks and check what's due."),
  more("zoho_projects", "Zoho Projects", "projects", "Read projects, tasks and milestones."),
  more("productboard", "Productboard", "projects", "Collect customer feedback and link it to features.", keyed),
  more("dart", "Dart", "projects", "Read tasks and add new ones."),
  // Bookkeeping
  more("freshbooks", "FreshBooks", "books", "Look up clients and projects."),
  more("freeagent", "FreeAgent", "books", "Read invoices, bills and bank balances."),
  more("moneybird", "Moneybird", "books", "Read invoices and contacts, and prepare new ones."),
  more("zoho_books", "Zoho Books", "books", "Read invoices, bills and expenses."),
  more("zoho_invoice", "Zoho Invoice", "books", "Prepare invoices and see who still owes."),
  more("zoho_expense", "Zoho Expense", "books", "Read expense reports and what's waiting."),
  more("zoho_billing", "Zoho Billing", "books", "Read subscriptions, plans and invoices."),
  // Payments and stores
  more("stripe", "Stripe", "sell", "Read payments, customers and subscriptions, and prepare invoices."),
  more("square", "Square", "sell", "Read orders, customers and daily sales."),
  more("gumroad", "Gumroad", "sell", "See sales and products."),
  more("shippo", "Shippo", "sell", "Track parcels and compare shipping rates.", keyed),
  more("zoho_inventory", "Zoho Inventory", "sell", "Check stock, orders and shipments."),
  // Marketing
  more("mailchimp", "Mailchimp", "marketing", "Read campaign results, and draft the next one."),
  more("kit", "Kit", "marketing", "Read subscribers and draft broadcasts."),
  more("omnisend", "Omnisend", "marketing", "Read contacts and campaign results.", keyed),
  more("zoho_campaigns", "Zoho Campaigns", "marketing", "Read lists and campaign results."),
  more("resend", "Resend", "marketing", "Check sent emails and prepare broadcasts.", keyed),
  more("google_business_profile", "Google Business Profile", "marketing", "Read reviews and keep your listing current."),
  more("youtube", "YouTube", "marketing", "See how videos do, and read comments."),
  more("reddit", "Reddit", "marketing", "Find what people say about your topic."),
  more("dub", "Dub", "marketing", "Make short links and see their clicks.", keyed),
  more("tiktok_ads", "TikTok Ads", "ads", "Read campaign results and spend."),
  more("pinterest_ads", "Pinterest Ads", "ads", "Read campaign results and spend."),
  more("reddit_ads", "Reddit Ads", "ads", "Read campaign results and spend."),
  // Reports and data
  more("google_analytics", "Google Analytics", "data", "Report on traffic, pages and conversions."),
  more("google_search_console", "Google Search Console", "data", "See the searches that bring people in."),
  more("microsoft_power_bi", "Power BI", "data", "Read dashboards, reports and datasets."),
  more("googlebigquery", "BigQuery", "data", "Look through tables, and run a query you approve.", keyed),
  more("zoho_analytics", "Zoho Analytics", "data", "Read reports and tables."),
  more("google_adsense", "Google AdSense", "data", "Report on ad earnings."),
  // Engineering
  more("github", "GitHub", "code", "Follow issues and pull requests, and write new ones."),
  more("gitlab", "GitLab", "code", "Follow issues, merge requests and pipelines."),
  more("bitbucket", "Bitbucket", "code", "Follow repositories and pull requests."),
  more("sentry", "Sentry", "code", "See new errors and how often they happen."),
  more("pagerduty", "PagerDuty", "code", "See open incidents and who's on call.", keyed),
  more("zoho_bugtracker", "Zoho BugTracker", "code", "Follow bugs and add new ones."),
  // Design and content
  more("figma", "Figma", "design", "Read files and comments."),
  more("canva", "Canva", "design", "Find designs and start new ones."),
  more("miro", "Miro", "design", "Read boards and add notes."),
  more("mural", "Mural", "design", "Read boards and add notes."),
  more("zeplin", "Zeplin", "design", "Find screens and read their notes.", keyed),
  more("contentful", "Contentful", "design", "Find entries and draft new content.", keyed),
  more("crowdin", "Crowdin", "design", "Follow translation progress."),
  // Forms, events and booking
  more("typeform", "Typeform", "forms", "Read answers and sum up what people said."),
  more("eventbrite", "Eventbrite", "forms", "See ticket sales and who's coming."),
  more("cal", "Cal.com", "forms", "Check bookings and open times."),
  more("microsoft_bookings", "Microsoft Bookings", "forms", "Check appointments and services."),
  more("zoho_bookings", "Zoho Bookings", "forms", "Check appointments and open times."),
  more("zoho_forms", "Zoho Forms", "forms", "Read form answers."),
  more("google_classroom", "Google Classroom", "forms", "See courses, classwork and due dates."),
  // Hiring and time
  more("greenhouse", "Greenhouse", "people", "Follow candidates, jobs and interviews."),
  more("zoho_recruit", "Zoho Recruit", "people", "Follow candidates and open jobs."),
  more("zoho_people", "Zoho People", "people", "Look up staff records and time off."),
  more("harvest", "Harvest", "people", "Report on hours, projects and budgets."),
  more("timely", "Timely", "people", "Report on hours by project."),
  // Meetings
  more("fathom", "Fathom", "meetings", "Find recorded calls and what was agreed."),
  more("zoho_meeting", "Zoho Meeting", "meetings", "Find meetings and recordings."),
];
