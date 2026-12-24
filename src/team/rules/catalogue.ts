import { BOOK_REGISTRY, type BookId } from "./books/books";
import { RULE_TOPICS, type RuleTopic } from "./seed/types";

export type RuleLink = {
  label: "League rule" | "Local variation" | "National rule";
  title: string;
  url: string;
  /** The rule itself, so an app can open it beside this one. */
  key: string;
  rule_set_id: string;
};

export type RuleGroup = {
  id: string;
  title: string;
  url: string;
  federation: string;
};

/** A local league's publication sits under the federation from which its rules descend. */
export function federationName(bookId: string | null, fallback: string) {
  let book = bookId ? BOOK_REGISTRY[bookId as BookId] : undefined;
  while (book?.extends) book = BOOK_REGISTRY[book.extends];
  return book?.name ?? fallback;
}

export function groupRules<T extends { rule_set_id: string; topic: RuleTopic }>(
  books: readonly RuleGroup[],
  entries: readonly T[],
) {
  const federations = new Map<
    string,
    { book: RuleGroup; topics: { topic: RuleTopic; entries: T[] }[] }[]
  >();
  for (const book of books) {
    const matching = entries.filter((entry) => entry.rule_set_id === book.id);
    if (!matching.length) continue;
    const topics = RULE_TOPICS.flatMap((topic) => {
      const rows = matching.filter((entry) => entry.topic === topic);
      return rows.length ? [{ topic, entries: rows }] : [];
    });
    const name = book.federation || book.title;
    const group = federations.get(name) ?? [];
    group.push({ book, topics });
    federations.set(name, group);
  }
  return [...federations].map(([federation, books]) => ({ federation, books }));
}
