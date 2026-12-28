// The words for what's deleted after a trial or plan ends, and when. Shared by the emails and the Billing page.
// The date is never worked out here: it's when the queued remove_brand job runs (removalOf in src/lib/closeout.ts).

import type { Product } from "./partner.ts";

/** What will be deleted, and when. `at` is an ISO time. */
export type Removal = { at: string; products: Product[] };

/** What goes when the brand is deleted in each product. Everything kept in this app's own database stays. */
const DELETED: Record<Product, string> = {
  arrowsterr: "your SEO work",
  capybaroar: "your social media posts and channels",
};

export const KEPT_LINE = "Your chats, knowledge and settings stay saved.";

/** "On Saturday, January 14, we'll delete your SEO work and your social media posts and channels." The browser's own time zone when none is given. */
export function removalLine(r: Removal, timezone?: string): string {
  const day = new Date(r.at).toLocaleDateString("en-US", { timeZone: timezone, weekday: "long", month: "long", day: "numeric" });
  return `On ${day}, we'll delete ${r.products.map((p) => DELETED[p]).join(" and ")}.`;
}
