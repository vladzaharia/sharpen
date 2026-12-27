// How the guides' search orders what it finds. The build puts this ahead of docs.js.

/** Lower case, with dashes and spaces alike and no apostrophes. */
export const normalize = (value) =>
  value
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[\s\p{Dash_Punctuation}]+/gu, " ")
    .trim();

/** The group the rinks stand in, whose guides are on their own host. */
export const RINKS = "Rinks";

/**
 * The heading of a guide that answers a normalized query: the one called just
 * that, then one with it in its name, then one with it among its other words.
 */
export function partAt({ name, parts = [] }, query) {
  if (query.length < 3 || name.includes(query)) return undefined;
  const opens = (text) => ` ${text}`.includes(` ${query}`);
  return (
    parts.find((part) => part.name === query || part.words.includes(query)) ??
    parts.find((part) => opens(part.name)) ??
    parts.find((part) => part.words.some(opens))
  );
}

/**
 * The guides that answer a normalized query, best first: the one whose everyday
 * word it is, then those with it in their title, then the rest. The rinks
 * follow the guides, and pages for developers never stand above either.
 */
export function ranked(guides, query) {
  const rank = ({ name, words, group }) =>
    (words.includes(query) ? 0 : name.includes(query) ? 1 : 2) +
    (group === "Development" ? 6 : group === RINKS ? 3 : 0);
  return guides
    .filter((guide) => guide.text.includes(query) || partAt(guide, query))
    .sort((a, b) => rank(a) - rank(b));
}
