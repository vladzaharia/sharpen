import type { RuleView } from "./store";

/** A word a reader may type and the words it also stands for. */
const SYNONYMS: Record<string, string[][]> = {
  pim: [["penalty", "minutes"]],
  ejection: [["ejected"]],
  sub: [["spare"], ["substitute"]],
  gm: [["game", "misconduct"]],
};

export const words = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

/** The typed words kept: at most 10 words and 100 characters, cut without an error. */
export const typedWords = (query: string) =>
  words(query.trim().slice(0, 100)).slice(0, 10);

/** Entries whose title, text, citation or topic have a word starting with every typed word (or a synonym). In memory: the sets hold about 80 entries. */
export function searchRules(entries: RuleView[], query: string): RuleView[] {
  const typed = typedWords(query);
  if (!typed.length) return entries;
  return entries.filter((entry) => {
    const haystack = words(
      `${entry.title} ${entry.body} ${entry.citation} ${entry.topic} ${entry.replaces ?? ""}`,
    );
    const has = (word: string) => haystack.some((h) => h.startsWith(word));
    return typed.every(
      (word) =>
        has(word) ||
        (SYNONYMS[word] ?? []).some((alternative) => alternative.every(has)),
    );
  });
}

/** Matches with the entries whose title holds every typed word first: the order Discord's `/rules` and the Player app list them in. */
export function rankRules(entries: RuleView[], text: string): RuleView[] {
  const typed = typedWords(text);
  const inTitle = (e: RuleView) => {
    const title = words(e.title);
    return typed.every((w) => title.some((t) => t.startsWith(w)));
  };
  return searchRules(entries, text).toSorted(
    (a, b) => Number(inTitle(b)) - Number(inTitle(a)),
  );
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
