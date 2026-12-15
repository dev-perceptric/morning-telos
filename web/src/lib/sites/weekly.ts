// The weekly page routine (issue #120): every Monday morning Theseus picks one search people make that no page on the
// website answers yet, and hands it to Archon, who adds the page and asks the owner to publish it. publish.ts adds it
// the first time a site is published (site_weekly_routine in 041_site_growth.sql), owned by the workspace's owner, who
// can change or stop it on the Routines page like any other routine. Pure.

const MONDAY = 1;
export const WEEKLY_ROUTINE = {
  title: "Weekly website page",
  instruction:
    "Pick this week's new page for our website with the weekly-site-page skill. Find one search people make that no page answers yet, then hand it to Archon to build the page and ask me to publish it.",
  day: MONDAY,
  at: "09:00",
} as const;
