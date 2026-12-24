import { PLAYER_NAME_MAX as NAME_MAX } from "../copy";
import { checkTeamText } from "../core/team-text";
import { InputError } from "../errors";
import { numbersOf, sameNumber } from "../people/facts";
import { cleanName } from "../profiles";
import type { Who } from "./games";
import { teamMembership } from "./league/matching";
import { normalizeName } from "./league/util";
import { PLAYER_KINDS, type PlayerKind, saveTeamKind } from "./positions";

type Sql = Pick<SqlStorage, "exec">;

export const ADD_PLAYER_REFUSAL =
  "Only a Captain, an Alternate or a manager of the team can add a player.";

export const REMOVE_PLAYER_REFUSAL =
  "Only a Captain, an Alternate or a manager of the team can remove a player.";
export const REMOVE_LEAGUE_REFUSAL =
  "A player from the league leaves with the league.";
export const REMOVE_ACCOUNT_REFUSAL =
  "A player with a Discord account leaves by losing the team role.";

export type ManualPlayer = {
  teamId: string;
  name: string;
  jersey?: string | number | null;
  kind: string;
  /** "Add anyway": the name is already on the team. */
  confirm?: boolean;
};

/** A player as the team shows them: their own name, or the Discord member's. */
const shown = (sql: Sql, personId: string) =>
  sql
    .exec<{ name: string }>(
      "SELECT COALESCE(NULLIF(TRIM(people.name), ''), members.name, 'Player') AS name FROM people LEFT JOIN profiles ON profiles.person_id = people.id LEFT JOIN members ON members.id = profiles.discord_id WHERE people.id = ?",
      personId,
    )
    .toArray()[0] ?? { name: "Player" };

/** The jersey as stored: "7" for 7 or "07", and "00" as it is; empty for none. Refuses anything but 0 to 99. */
export function jerseyOf(raw: string | number | null | undefined) {
  const text = String(raw ?? "").trim();
  if (!text) return "";
  if (!/^\d{1,2}$/.test(text))
    throw new InputError("Jersey number is 0 to 99.", "jersey");
  return text === "00" ? text : String(Number(text));
}

/**
 * Adds a player who has no Discord account or league record yet: a person and a place on the team, in one
 * transaction, with the Captain's answer to Skater or Goalie for that team. Returns the person's id.
 * The caller is the one gate for pause and Teams being on.
 */
export function addManualPlayer(
  sql: Sql,
  who: Who,
  now: number,
  input: ManualPlayer,
): { personId: string; name: string; jersey: string; kind: PlayerKind } {
  const { teamId } = input;
  const team = sql
    .exec<{ id: string }>(
      "SELECT id FROM teams WHERE id = ? AND archived_at IS NULL",
      teamId,
    )
    .toArray()[0];
  if (!team) throw new InputError("Team not found.");
  const rank = who.rank(teamId);
  if (!who.access.manager && rank !== "captain" && rank !== "alternate")
    throw new InputError(ADD_PLAYER_REFUSAL);
  const name = cleanName(String(input.name ?? ""));
  if (!name) throw new InputError("Enter a name.", "name");
  if (name.length > NAME_MAX)
    throw new InputError(`Name is ${NAME_MAX} characters or fewer.`, "name");
  checkTeamText(name, "name");
  const jersey = jerseyOf(input.jersey);
  const kind = PLAYER_KINDS.find((k) => k === input.kind);
  if (!kind) throw new InputError("Choose Skater or Goalie.", "kind");
  const ids = teamMembership(sql, teamId).map((m) => m.personId);
  const numbers = numbersOf(sql, ids, teamId);
  const members = ids.map((id) => ({
    ...shown(sql, id),
    number: numbers.get(id) ?? "",
  }));
  if (jersey) {
    const holder = members.find((m) => sameNumber(m.number, jersey));
    if (holder)
      throw new InputError(`${holder.name} has number ${jersey}.`, "jersey");
  }
  const key = normalizeName(name);
  const same = members.find((m) => normalizeName(m.name) === key);
  if (same && input.confirm !== true)
    throw new InputError(`${same.name} is already on the team.`, "force");
  const personId = crypto.randomUUID();
  sql.exec(
    "INSERT INTO people (id, name, number, origin) VALUES (?, ?, ?, 'manual')",
    personId,
    name,
    jersey,
  );
  sql.exec(
    "INSERT INTO team_players (team_id, person_id, added_by, added_at) VALUES (?, ?, ?, ?)",
    teamId,
    personId,
    who.actorId,
    now,
  );
  saveTeamKind(sql, personId, teamId, kind, "ca", who.actorId, now);
  return { personId, name, jersey, kind };
}

/** Whether the player was added by hand to this team and has no Discord account: the only players Remove from team takes off. */
export const removable = (sql: Sql, teamId: string, personId: string) =>
  sql
    .exec(
      `SELECT 1 FROM team_players JOIN people ON people.id = team_players.person_id
       WHERE team_players.team_id = ? AND team_players.person_id = ? AND people.merged_into IS NULL AND people.origin = 'manual'
         AND NOT EXISTS (SELECT 1 FROM profiles WHERE profiles.person_id = people.id)`,
      teamId,
      personId,
    )
    .toArray().length > 0;

/**
 * Takes a player added by hand off a team: the place on the team and that team's Skater or Goalie answer, in one
 * transaction. The person stays, so past attendance, statistics and penalties keep their name. Upcoming answers, lineup places and duties on
 * that team go too, and so do their duty opt-ins. A player with a Discord account leaves by losing the role instead.
 */
export function removeManualPlayer(
  sql: Sql,
  who: Who,
  now: number,
  input: { teamId: string; personId: string },
): { name: string } {
  const { teamId, personId } = input;
  const team = sql
    .exec("SELECT 1 FROM teams WHERE id = ? AND archived_at IS NULL", teamId)
    .toArray();
  if (!team.length) throw new InputError("Team not found.");
  const rank = who.rank(teamId);
  if (!who.access.manager && rank !== "captain" && rank !== "alternate")
    throw new InputError(REMOVE_PLAYER_REFUSAL);
  const here = sql
    .exec(
      "SELECT 1 FROM team_players JOIN people ON people.id = team_players.person_id WHERE team_players.team_id = ? AND team_players.person_id = ? AND people.merged_into IS NULL",
      teamId,
      personId,
    )
    .toArray();
  if (!here.length) throw new InputError("That player is not on this team.");
  if (
    sql.exec("SELECT 1 FROM profiles WHERE person_id = ?", personId).toArray()
      .length
  )
    throw new InputError(REMOVE_ACCOUNT_REFUSAL);
  if (!removable(sql, teamId, personId))
    throw new InputError(REMOVE_LEAGUE_REFUSAL);
  const { name } = shown(sql, personId);
  const upcoming = `SELECT id FROM games WHERE team_id = ? AND starts_at > ? AND status = 'scheduled'`;
  sql.exec(
    `DELETE FROM availability WHERE person_id = ? AND game_id IN (${upcoming})`,
    personId,
    teamId,
    now,
  );
  sql.exec(
    "DELETE FROM event_answers WHERE person_id = ? AND event_id IN (SELECT id FROM team_events WHERE team_id = ? AND starts_at > ?)",
    personId,
    teamId,
    now,
  );
  sql.exec(
    `UPDATE rosters SET revision = revision + 1, updated_by = ?, updated_at = ?
     WHERE game_id IN (SELECT game_id FROM roster_slots WHERE person_id = ? AND game_id IN (${upcoming}))`,
    who.actorId,
    now,
    personId,
    teamId,
    now,
  );
  sql.exec(
    `UPDATE roster_slots SET person_id = NULL, locked = 0, vacated_by = NULL
     WHERE person_id = ? AND game_id IN (${upcoming})`,
    personId,
    teamId,
    now,
  );
  sql.exec(
    `UPDATE game_duties SET person_id = NULL, version = version + 1, set_by = ?, set_at = ?
     WHERE person_id = ? AND game_id IN (${upcoming})`,
    who.actorId,
    now,
    personId,
    teamId,
    now,
  );
  sql.exec(
    "DELETE FROM duty_optins WHERE person_id = ? AND team_id = ?",
    personId,
    teamId,
  );
  sql.exec(
    "DELETE FROM player_kinds WHERE person_id = ? AND team_id = ?",
    personId,
    teamId,
  );
  sql.exec(
    "DELETE FROM team_players WHERE team_id = ? AND person_id = ?",
    teamId,
    personId,
  );
  return { name };
}
