import { PLAYER_NAME_MAX as NAME_MAX } from "../copy";
import { InputError } from "../errors";
import type { Who } from "./games";
import { teamMembership } from "./league/matching";
import { normalizeName } from "./league/util";
import { PLAYER_KINDS, type PlayerKind, saveTeamKind } from "./positions";

type Sql = Pick<SqlStorage, "exec">;

export const ADD_PLAYER_REFUSAL =
  "Only a Captain, an Alternate or a manager of the team can add a player.";

export type ManualPlayer = {
  teamId: string;
  name: string;
  jersey?: string | number | null;
  kind: string;
  /** "Add anyway": the name is already on the team. */
  confirm?: boolean;
};

/** A player as the team shows them: their own name, or the Discord member's, and their number. */
const shown = (sql: Sql, personId: string) =>
  sql
    .exec<{ name: string; number: string }>(
      "SELECT COALESCE(NULLIF(TRIM(people.name), ''), members.name, 'Player') AS name, people.number FROM people LEFT JOIN profiles ON profiles.person_id = people.id LEFT JOIN members ON members.id = profiles.discord_id WHERE people.id = ?",
      personId,
    )
    .toArray()[0] ?? { name: "Player", number: "" };

/** The jersey as stored: "7" for 7 or "07"; empty for none. Refuses anything but 0 to 99. */
export function jerseyOf(raw: string | number | null | undefined) {
  const text = String(raw ?? "").trim();
  if (!text) return "";
  if (!/^\d{1,2}$/.test(text))
    throw new InputError("Jersey number is 0 to 99.", "jersey");
  return String(Number(text));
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
  const name = String(input.name ?? "").trim();
  if (!name) throw new InputError("Enter a name.", "name");
  if (name.length > NAME_MAX)
    throw new InputError(`Name is ${NAME_MAX} characters or fewer.`, "name");
  const jersey = jerseyOf(input.jersey);
  const kind = PLAYER_KINDS.find((k) => k === input.kind);
  if (!kind) throw new InputError("Choose Skater or Goalie.", "kind");
  const members = teamMembership(sql, teamId).map((m) =>
    shown(sql, m.personId),
  );
  if (jersey) {
    const holder = members.find((m) => m.number === jersey);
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
