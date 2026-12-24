import { BOOK_REGISTRY, type BookId } from "./books/books";
import type { RuleView } from "./store";

/** What a search reads of a rule. */
type Searched = Pick<
  RuleView,
  "group" | "title" | "body" | "citation" | "topic"
> &
  Partial<Pick<RuleView, "provider" | "replaces">>;

/** A word a reader may type and the words it also stands for. */
const SYNONYMS = new Map<string, string[][]>([
  ["pim", [["penalty", "minutes"]]],
  ["ejection", [["eject"]]],
  ["sub", [["spare"], ["substitute"]]],
  ["gm", [["game", "misconduct"]]],
]);

export const words = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    // Preserve the distinction between Rule 205(c), Rule 205 and a reference to page 205.
    .replace(/\b(\d{3})\s*\(\s*([a-z])\s*\)/g, "$1$2")
    .replace(/\b(?:p\.\s*|page\s+)(\d+)\b/g, "p$1")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

/** The typed words kept: at most 10 words and 100 characters, cut without an error. */
export const typedWords = (query: string) =>
  words(query.trim().slice(0, 100)).slice(0, 10);

/** Entries whose title, text, citation or topic have a word starting with every typed word (or a synonym). */
export function searchRules<T extends Searched>(
  entries: T[],
  query: string,
): T[] {
  const typed = typedWords(query);
  if (!typed.length) return entries;
  return entries.filter((entry) => {
    const book = entry.provider ?? entry.group;
    const publisher = BOOK_REGISTRY[book as BookId]?.name ?? "";
    const haystack = words(
      `${book} ${publisher} rules ${entry.title} ${entry.body} ${entry.citation} ${entry.topic} ${entry.replaces ?? ""}`,
    );
    const range = /^(\d{3})–(\d{3})\b/.exec(entry.citation);
    const has = (word: string) =>
      (/^p\d+$/.test(word)
        ? haystack.includes(word)
        : haystack.some((h) => h.startsWith(word))) ||
      (range !== null &&
        /^\d{3}$/.test(word) &&
        Number(word) >= Number(range[1]) &&
        Number(word) <= Number(range[2]));
    return typed.every(
      (word) =>
        has(word) ||
        SYNONYMS.get(word)?.some((alternative) => alternative.every(has)),
    );
  });
}

/** Exact titles, then title-prefix matches, then other matches, in catalogue order within each group. */
export function rankRules(entries: RuleView[], text: string): RuleView[] {
  const typed = typedWords(text);
  if (!typed.length) return entries;
  const exact: RuleView[] = [];
  const titles: RuleView[] = [];
  const other: RuleView[] = [];
  const query = typed.join(" ");
  for (const entry of searchRules(entries, text)) {
    const title = words(entry.title);
    if (title.join(" ") === query) {
      exact.push(entry);
      continue;
    }
    const matchesTitle = typed.every((word) =>
      title.some((token) => token.startsWith(word)),
    );
    (matchesTitle ? titles : other).push(entry);
  }
  return [...exact, ...titles, ...other];
}

/** The short source: "KHL rules p.13", or "USAH 201(a)" for USA Hockey's own. */
export function ruleSource(entry: RuleView) {
  const short =
    entry.group === "usah"
      ? `USAH ${entry.citation.split(", p.")[0]}`
      : `${(entry.provider ?? "league").toUpperCase()} rules p.${entry.page}`;
  // A select option's description holds 100 characters.
  return short.length > 100 ? `${short.slice(0, 99)}…` : short;
}
