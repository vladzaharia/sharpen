import type { RuleView } from "./store";

/** A word a reader may type and the words it also stands for. */
const SYNONYMS: Record<string, string[][]> = {
  pim: [["penalty", "minutes"]],
  ejection: [["ejected"]],
  sub: [["spare"], ["substitute"]],
  gm: [["game", "misconduct"]],
};

const words = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

/** Entries whose title, text, citation or topic have a word starting with every typed word (or a synonym). In memory: the sets hold about 80 entries. */
export function searchRules(entries: RuleView[], query: string): RuleView[] {
  const typed = words(query);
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
