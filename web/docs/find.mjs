// How the guides' search orders what it finds. The build puts this ahead of docs.js.

/** Lower case, with dashes and spaces alike and no apostrophes. */
export const normalize = (value) =>
  value
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[\s\p{Dash_Punctuation}]+/gu, " ")
    .trim();

/**
 * The guides that answer a normalized query, best first: the one whose everyday
 * word it is, then those with it in their title, then the rest. Pages for
 * developers never stand above a guide.
 */
export function ranked(guides, query) {
  const rank = ({ name, words, group }) =>
    (words.includes(query) ? 0 : name.includes(query) ? 1 : 2) +
    (group === "Development" ? 3 : 0);
  return guides
    .filter(({ text }) => text.includes(query))
    .sort((a, b) => rank(a) - rank(b));
}
