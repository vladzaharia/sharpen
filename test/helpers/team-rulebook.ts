import type { BookId } from "../../src/team/rules/books/books";

/** The administrator enables a book before assigning it to the team. */
export function chooseBook(
  sql: Pick<SqlStorage, "exec">,
  team: string,
  book: BookId | "none" = "khl",
  date = "2026-01-01",
) {
  if (book !== "none")
    sql.exec(
      "INSERT OR IGNORE INTO rulebooks_enabled (rulebook,set_by,set_at) VALUES (?, 'admin', 1)",
      book,
    );
  sql.exec(
    "INSERT INTO team_rulebooks (team_id,rulebook,from_date,set_by,set_at,version) VALUES (?, ?, ?, 'admin', 1, 1)",
    team,
    book,
    date,
  );
}
