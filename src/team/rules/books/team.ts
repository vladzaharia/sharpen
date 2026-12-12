import { Temporal } from "@js-temporal/polyfill";
import { sourceOf } from "../../league/sources";
import { BOOK_IDS, type BookId } from "./books";

/**
 * Which rulebooks a server has enabled and which one each team plays under
 * (rulebook design 3.1, 3.2). The dated choice remains available after a book is disabled for new choices.
 */
type Sql = Pick<SqlStorage, "exec">;
const isBook = (id: unknown): id is BookId => BOOK_IDS.includes(id as BookId);

// Keep existing single-book rows and the inheritance trigger intact. A combined
// choice is an ordered JSON list, most specific (governing) book first.
export function selectedBooks(choice: string): BookId[] {
  if (isBook(choice)) return [choice];
  if (!choice.startsWith("[")) return [];
  try {
    const ids: unknown = JSON.parse(choice);
    return Array.isArray(ids) && ids.every(isBook) ? ids : [];
  } catch {
    return [];
  }
}
export function bookChoice(ids: readonly string[]) {
  return ids.length > 1 ? JSON.stringify(ids) : (ids[0] ?? "none");
}

/**
 * Books for a game on the server's local date, governing book first.
 * Undefined means no choice yet. An empty list means None or an unknown book.
 * Only the first choice applies retroactively.
 */
export function teamBooksAt(
  sql: Sql,
  teamId: string,
  date: string,
): BookId[] | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("A date is needed.");
  Temporal.PlainDate.from(date, { overflow: "reject" });
  const row =
    sql
      .exec<{ rulebook: string }>(
        "SELECT rulebook FROM team_rulebooks WHERE team_id = ? AND from_date <= ? ORDER BY from_date DESC LIMIT 1",
        teamId,
        date,
      )
      .toArray()[0] ??
    sql
      .exec<{ rulebook: string }>(
        "SELECT rulebook FROM team_rulebooks WHERE team_id = ? ORDER BY from_date LIMIT 1",
        teamId,
      )
      .toArray()[0];
  return row ? selectedBooks(row.rulebook) : undefined;
}

export function teamRulebook(
  sql: Sql,
  teamId: string,
  date: string,
): BookId | null {
  return teamBooksAt(sql, teamId, date)?.[0] ?? null;
}

/** The rulebooks an administrator has enabled, in registry order; none on a new server. A stored book this build does not know is left out. */
export function rulebooksOn(sql: Sql): BookId[] {
  const enabled = new Set(
    sql
      .exec<{ rulebook: string }>("SELECT rulebook FROM rulebooks_enabled")
      .toArray()
      .map((row) => row.rulebook),
  );
  return BOOK_IDS.filter((id) => enabled.has(id));
}

/**
 * The rulebook a league suggests, for a league suspension no team is linked to:
 * it has no team row, so it resolves through its own league (design 2.2), as it
 * reads that league's rules today. Null for any other league.
 */
export function leagueRulebook(
  provider: string | null,
  leagueRef: string | null,
): BookId | null {
  const league = provider ? sourceOf(provider)?.league : undefined;
  return leagueRef && league?.refs.includes(leagueRef)
    ? (league.rulebook ?? null)
    : null;
}
