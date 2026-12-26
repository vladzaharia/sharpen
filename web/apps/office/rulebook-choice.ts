import { editionWords, NO_RULEBOOK } from "../../../src/copy";
import type { RulebookSettings } from "../../../src/team/rules/books/settings";

export type Book = RulebookSettings["books"][number];
export type BookId = Book["id"];
export type BookTeam = RulebookSettings["teams"][number];

/** What can be chosen: each book that is on, alone and with the ones it builds on. */
export function choices(books: readonly Book[]): BookId[][] {
  const on = (id: string | null | undefined) =>
    books.find((book) => book.id === id && book.enabled);
  return books.flatMap((first) => {
    const chains: BookId[][] = [];
    const chain: BookId[] = [];
    for (
      let book = on(first.id);
      book && !chain.includes(book.id);
      book = on(book.parent)
    ) {
      chain.push(book.id);
      chains.push([...chain]);
    }
    return chains;
  });
}

export const sameBooks = (a: readonly BookId[], b: readonly BookId[]) =>
  a.length === b.length && a.every((id) => b.includes(id));

/** Leaving the club's books, or taking them back, is a change too. */
export const settles = (
  editing: { selected: readonly BookId[]; inherited: boolean },
  chosen: readonly BookId[],
  inherit: boolean,
) => !sameBooks(editing.selected, chosen) || inherit !== editing.inherited;

/** The names of chosen books: each before the one it builds on. */
export function namesOf(books: readonly Book[], chosen: readonly BookId[]) {
  const depth = (id: string | null | undefined): number =>
    id ? 1 + depth(books.find((book) => book.id === id)?.parent) : 0;
  return [...chosen]
    .sort((a, b) => depth(b) - depth(a))
    .map((id) => books.find((book) => book.id === id)?.name ?? id);
}

/** A team's row: what it plays by, and whether that is the server's choice. */
export function teamLine(books: readonly Book[], team: BookTeam) {
  const names = namesOf(books, team.selected);
  return [
    names.length ? `Plays by: ${names.join(", ")}` : NO_RULEBOOK,
    ...(team.id ? [team.inherited ? "As the server" : "Its own"] : []),
  ].join(" · ");
}

/** A book's row: its edition, and the teams that keep it from turning off. */
export function usedLine(book: Book, teams: readonly BookTeam[]) {
  const by = teams.filter((team) => team.selected.includes(book.id));
  return by.length
    ? `${editionWords(book.edition)} · Used by ${by.map((team) => team.name).join(", ")}`
    : editionWords(book.edition);
}
