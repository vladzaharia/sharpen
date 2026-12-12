import type { Access } from "../../../core/access";
import { InputError } from "../../../errors";
import { saveDefault, serverDefault } from "../../defaults";
import { freezeClosedTeamRules, recountRulebookTeam } from "../../discipline";
import { seedForBook } from "../store";
import { BOOKS } from "./books";
import { rulebooksOn, teamRulebook } from "./team";

/** Offer the registered books with a published catalogue. The registry also contains future books. */
const publishedBooks = BOOKS.flatMap((book) => {
  const edition = seedForBook(book.id);
  return edition
    ? [{ id: book.id, name: book.name, edition: edition.revisionLabel }]
    : [];
});

function teams(sql: SqlStorage, today: string, teamId?: string) {
  return sql
    .exec<{
      id: string;
      name: string;
      version: number;
      inherited: number;
      suspensions: number;
    }>(
      `SELECT t.id, t.name,
     COALESCE((SELECT inherited FROM team_rulebooks WHERE team_id=t.id AND from_date<=? ORDER BY from_date DESC LIMIT 1),1) AS inherited,
     COALESCE((SELECT SUM(version) FROM team_rulebooks WHERE team_id = t.id), 0) AS version,
     EXISTS(SELECT 1 FROM suspensions WHERE team_id = t.id) AS suspensions
     FROM teams t WHERE t.archived_at IS NULL ${teamId !== undefined ? "AND t.id = ?" : ""}
     ORDER BY t.name COLLATE NOCASE, t.id`,
      today,
      ...(teamId !== undefined ? [teamId] : []),
    )
    .toArray()
    .map((team) => ({
      ...team,
      inherited: !!team.inherited,
      rulebook: teamRulebook(sql, team.id, today) ?? "none",
    }));
}

export function rulebookSettings(sql: SqlStorage, today: string) {
  const enabled = rulebooksOn(sql);
  return {
    serverDefault: serverDefault(sql, "rulebook"),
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
      if (serverDefault(sql, "rulebook").choice === book.id)
        throw new InputError("Change the server default first.");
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
  const inherited = payload.rulebook === "default";
  const choice = inherited
    ? serverDefault(sql, "rulebook").choice
    : (book?.id ?? "none");
  if (
    (!inherited && payload.rulebook !== "none" && !book) ||
    (choice !== "none" && !rulebooksOn(sql).some((id) => id === choice))
  )
    throw new InputError("Choose an enabled rulebook.");
  if (payload.scope === "server") {
    if (!access.administrator)
      throw new InputError(
        "Only a server administrator can change the default rulebook.",
      );
    if (inherited || payload.teamId)
      throw new InputError("Choose an enabled rulebook.");
    const affected = teams(sql, today).filter(
      (team) => team.inherited && team.rulebook !== choice,
    );
    if (affected.some((team) => team.suspensions) && payload.confirmed !== true)
      throw new InputError("Confirm the rulebook change for these teams.");
    if (
      saveDefault(
        sql,
        "rulebook",
        choice,
        payload.expectedVersion,
        actor,
        now,
        today,
      )
    ) {
      for (const team of affected)
        assign(sql, team, choice, true, actor, today, now);
    }
    return;
  }
  const team =
    typeof payload.teamId === "string"
      ? teams(sql, today, payload.teamId)[0]
      : undefined;
  if (!team) throw new InputError("Choose an active team.");
  if (team.version !== payload.expectedVersion)
    throw new InputError("This team’s rulebook changed. Reload and try again.");
  if (team.rulebook === choice && team.inherited === inherited) return;
  if (
    team.rulebook !== choice &&
    team.suspensions &&
    payload.confirmed !== true
  )
    throw new InputError("Confirm the rulebook change for this team.");
  assign(sql, team, choice, inherited, actor, today, now);
}

function assign(
  sql: SqlStorage,
  team: ReturnType<typeof teams>[number],
  choice: string,
  inherited: boolean,
  actor: string,
  today: string,
  now: number,
) {
  if (team.rulebook !== choice) freezeClosedTeamRules(sql, team.id, now);
  sql.exec(
    `INSERT INTO team_rulebooks (team_id, rulebook, from_date, set_by, set_at, version,inherited)
    VALUES (?, ?, ?, ?, ?, 1,?) ON CONFLICT(team_id, from_date) DO UPDATE SET
    rulebook = excluded.rulebook, inherited=excluded.inherited, set_by = excluded.set_by, set_at = excluded.set_at, version = team_rulebooks.version + 1`,
    team.id,
    choice,
    today,
    actor,
    now,
    Number(inherited),
  );
  audit(
    sql,
    `team-rulebook:${team.id}`,
    team.rulebook,
    { inherited, rulebook: choice, from: today },
    actor,
    now,
    team.id,
  );
  if (team.rulebook !== choice) recountRulebookTeam(sql, team.id, now);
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
