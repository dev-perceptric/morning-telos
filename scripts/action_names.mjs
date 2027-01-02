// Turns an app's raw action names into the short list a page shows. Used by fetch_actions.mjs and fetch_catalog.mjs.

/** The most names kept for each list. The page says how many more there are. */
const KEEP = 60;

// Words that say how the app's API works, which mean nothing to a customer.
const HARD = /\b(schema|webhook|api|graphql|batch|bulk|odata|metadata|oauth|token|endpoint|cursor|uuid|enum|mutation|deprecated|payload|json|custom api call|raw|gid|ids?|authorize|device|pins?|schemas|devices|url unfurl|audit|whoami|who am i|beta|helper|sdk|mapping|layouts?|locales?|timezones?|current user)\b/i;
// Deleting stays in the app itself, so a page never offers it.
const GONE = /\b(delete|remove|cancel|void|refund|close|archive|deactivate|disable|unsubscribe|purge|dispute|payout|renew session|test auth\w*)/i;
export const cleanActions = (found) => {
  // "Create deal" and "Create deals" read as one.
  const key = (t) => t.toLowerCase().replace(/ies\b/g, "y").replace(/s\b/g, "").replace(/ (a|an|the)\b/g, "");
  const seen = new Map(), names = found.filter((n) => !GONE.test(n) || /unarchive|undelete/i.test(n));
  for (const n of names) {
    const t = n.replace(/\s*\((beta|legacy|v\d+|deprecated)[^)]*\)/gi, "").replace(/[_\s]+/g, " ").replace(/—/g, "-").trim();
    if (t && t.length <= 48 && !seen.has(key(t))) seen.set(key(t), t[0].toUpperCase() + t.slice(1));
  }
  const all = [...seen.values()];
  const easy = all.filter((t) => !HARD.test(t)).sort((a, b) => a.split(" ").length - b.split(" ").length || a.localeCompare(b));
  return { n: new Set(names).size, names: easy.slice(0, KEEP) };
};
