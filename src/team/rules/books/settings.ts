import type { Access } from "../../../core/access";
import { InputError } from "../../../errors";
import { freezeClosedTeamRules, recountRulebookTeam } from "../../discipline";
import { SEED_SETS } from "../store";
import { BOOKS } from "./books";
import { rulebooksOn, teamRulebook } from "./team";

/** Offer the registered books with a published catalogue. The registry also contains future books. */
const publishedBooks = BOOKS.flatMap((book) => {
  const edition = SEED_SETS.find(
    (set) => (set.provider ?? set.authority) === book.id,
  );
  return edition
    ? [{ id: book.id, name: book.name, edition: edition.revisionLabel }]
    : [];
});

function teams(sql: SqlStorage, today: string, teamId?: string) {
  return sql
    .exec<{ id: string; name: string; version: number; suspensions: number }>(
      `SELECT t.id, t.name,
     COALESCE((SELECT SUM(version) FROM team_rulebooks WHERE team_id = t.id), 0) AS version,
     EXISTS(SELECT 1 FROM suspensions WHERE team_id = t.id) AS suspensions
     FROM teams t WHERE t.archived_at IS NULL ${teamId !== undefined ? "AND t.id = ?" : ""}
     ORDER BY t.name COLLATE NOCASE, t.id`,
      ...(teamId !== undefined ? [teamId] : []),
    )
    .toArray()
    .map((team) => ({
      ...team,
      rulebook: teamRulebook(sql, team.id, today) ?? "none",
    }));
}

export function rulebookSettings(sql: SqlStorage, today: string) {
  const enabled = rulebooksOn(sql);
  return {
    books: publishedBooks.map((book) => ({
      ...book,
      enabled: enabled.includes(book.id),
    })),
    teams: teams(sql, today),
  };
}
export type RulebookSettings = ReturnType<typeof rulebookSettings>;

/** The caller wraps lookup, write, audit and any resulting recount in the Workshop mutation transaction. */
export function changeRulebook(
  sql: SqlStorage,
  access: Pick<Access, "administrator" | "manager">,
  actor: string,
  payload: Record<string, unknown>,
  today: string,
  now: number,
): void {
  const book = publishedBooks.find((book) => book.id === payload.rulebook);
  if (payload.action === "rulebooks-set") {
    if (!access.administrator)
      throw new InputError(
        "Only a server administrator can enable or disable rulebooks.",
      );
    if (!book || typeof payload.enabled !== "boolean")
      throw new InputError("Choose a rulebook.");
    const enabled = rulebooksOn(sql).includes(book.id);
    if (enabled === payload.enabled) return;
    if (payload.enabled) {
      sql.exec(
        "INSERT INTO rulebooks_enabled (rulebook, set_by, set_at) VALUES (?, ?, ?)",
        book.id,
        actor,
        now,
      );
    } else {
      const users = teams(sql, today).filter(
        (team) => team.rulebook === book.id,
      );
      if (users.length)
        throw new InputError(
          `Used by ${users.map((team) => team.name).join(", ")}.`,
        );
      sql.exec("DELETE FROM rulebooks_enabled WHERE rulebook = ?", book.id);
    }
    audit(sql, `rulebook:${book.id}`, enabled, payload.enabled, actor, now);
    return;
  }
  if (!access.manager)
    throw new InputError("Only a manager can choose a team’s rulebook.");
  if (
    payload.rulebook !== "none" &&
    (!book || !rulebooksOn(sql).includes(book.id))
  )
    throw new InputError("Choose an enabled rulebook.");
  const team =
    typeof payload.teamId === "string"
      ? teams(sql, today, payload.teamId)[0]
      : undefined;
  if (!team) throw new InputError("Choose an active team.");
  if (team.version !== payload.expectedVersion)
    throw new InputError("This team’s rulebook changed. Reload and try again.");
  const choice = book?.id ?? "none";
  if (team.rulebook === choice) return;
  if (team.suspensions && payload.confirmed !== true)
    throw new InputError("Confirm the rulebook change for this team.");
  freezeClosedTeamRules(sql, team.id, now);
  sql.exec(
    `INSERT INTO team_rulebooks (team_id, rulebook, from_date, set_by, set_at, version)
    VALUES (?, ?, ?, ?, ?, 1) ON CONFLICT(team_id, from_date) DO UPDATE SET
    rulebook = excluded.rulebook, set_by = excluded.set_by, set_at = excluded.set_at, version = team_rulebooks.version + 1`,
    team.id,
    choice,
    today,
    actor,
    now,
  );
  audit(
    sql,
    `team-rulebook:${team.id}`,
    team.rulebook,
    { rulebook: choice, from: today },
    actor,
    now,
    team.id,
  );
  recountRulebookTeam(sql, team.id, now);
}

function audit(
  sql: SqlStorage,
  subject: string,
  before: unknown,
  after: unknown,
  actor: string,
  now: number,
  teamId: string | null = null,
) {
  sql.exec(
    "INSERT INTO team_audit (team_id, subject, before, after, actor_id, at) VALUES (?, ?, ?, ?, ?, ?)",
    teamId,
    subject,
    JSON.stringify(before),
    JSON.stringify(after),
    actor,
    now * 1000,
  );
}
