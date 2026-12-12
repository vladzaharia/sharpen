import { Temporal } from "@js-temporal/polyfill";
import {
  KHL_LEAGUE_REF,
  KHL_LEGACY_LEAGUE_REF,
} from "../../league/sources/khl/refs";
import { BOOK_IDS, type BookId } from "./books";

/**
 * Which rulebooks a server has enabled and which one each team plays under
 * (rulebook design 3.1, 3.2). The dated choice remains available after a book is disabled for new choices.
 */
type Sql = Pick<SqlStorage, "exec">;
const isBook = (id: unknown): id is BookId => BOOK_IDS.includes(id as BookId);

/**
 * The rulebook a team played under on a date (`YYYY-MM-DD`, the server's day:
 * callers pass `Temporal.Now.plainDateISO(zone)`, America/Los_Angeles unless
 * the server set another zone), or null for None, for a team that never chose, and for a stored book
 * this build does not know. A change applies from its own day; the team's first
 * choice applies to its whole history (design 2.3), so a date before it reads
 * that choice.
 */
export function teamChoiceAt(
  sql: Sql,
  teamId: string,
  date: string,
): BookId | "none" | undefined {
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
  return row ? (isBook(row.rulebook) ? row.rulebook : "none") : undefined;
}

export function teamRulebook(
  sql: Sql,
  teamId: string,
  date: string,
): BookId | null {
  const book = teamChoiceAt(sql, teamId, date);
  return book && book !== "none" ? book : null;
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
  return provider === "khl" &&
    (leagueRef === KHL_LEAGUE_REF || leagueRef === KHL_LEGACY_LEAGUE_REF)
    ? "khl"
    : null;
}
