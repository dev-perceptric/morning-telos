// Shortening text without cutting an emoji in half. Most emoji take two of the units String.slice counts, and half of
// one isn't valid text: the database and the AI both refuse the whole message it's in. Pure, and safe in the browser.

// The first and the second half of a pair (https://developer.mozilla.org/docs/Glossary/Surrogate_pair).
const FIRST_HALF = /[\uD800-\uDBFF]$/;
const SECOND_HALF = /^[\uDC00-\uDFFF]/;

/** The start of a text, at most `max` units long. An emoji that doesn't fit whole is left out. */
export function cutText(text: string, max: number): string {
  const head = text.slice(0, max);
  return FIRST_HALF.test(head) && SECOND_HALF.test(text.slice(head.length, head.length + 1)) ? head.slice(0, -1) : head;
}
