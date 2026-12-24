import type { RulebookSettings } from "../../../src/team/rules/books/settings";

export type Book = RulebookSettings["books"][number];
export type BookId = Book["id"];
export type BookTeam = RulebookSettings["teams"][number];

/** The book that decides where the chosen ones differ: no other of them builds on it. */
export const governing = (books: readonly Book[], chosen: readonly BookId[]) =>
  chosen.length < 2
    ? undefined
    : chosen.find(
        (id) =>
          !books.some((book) => chosen.includes(book.id) && book.parent === id),
      );

/** Books apply together when each builds on the next. */
export function goTogether(books: readonly Book[], chosen: readonly BookId[]) {
  if (chosen.length < 2) return true;
  let id: string | null | undefined = governing(books, chosen);
  let count = 0;
  while (id && chosen.some((one) => one === id)) {
    count += 1;
    id = books.find((book) => book.id === id)?.parent;
  }
  return count === chosen.length;
}

export const sameBooks = (a: readonly BookId[], b: readonly BookId[]) =>
  a.length === b.length && a.every((id) => b.includes(id));

/** Leaving the club's books, or taking them back, is a change too. */
export const settles = (
  editing: { selected: readonly BookId[]; inherited: boolean },
  chosen: readonly BookId[],
  inherit: boolean,
) => !sameBooks(editing.selected, chosen) || inherit !== editing.inherited;

/** What a team plays by: each chosen book before the one it builds on. */
export function playsBy(books: readonly Book[], chosen: readonly BookId[]) {
  const depth = (id: string | null | undefined): number =>
    id ? 1 + depth(books.find((book) => book.id === id)?.parent) : 0;
  const names = [...chosen]
    .sort((a, b) => depth(b) - depth(a))
    .map((id) => books.find((book) => book.id === id)?.name ?? id);
  return `Plays by: ${names.join(", ") || "no rulebook"}`;
}

/** A team's row: what it plays by, and whether that is the server's choice. */
export const teamLine = (books: readonly Book[], team: BookTeam) =>
  team.id && !team.inherited && !team.selected.length
    ? "No rulebook, set by the team"
    : `${playsBy(books, team.selected)}${team.id ? ` · ${team.inherited ? "As the server" : "Its own"}` : ""}`;

/** A book's row: its edition, and the teams that keep it from turning off. */
export function usedLine(book: Book, teams: readonly BookTeam[]) {
  const by = teams.filter((team) => team.selected.includes(book.id));
  return by.length
    ? `${book.edition} · Used by ${by.map((team) => team.name).join(", ")}`
    : book.edition;
}
