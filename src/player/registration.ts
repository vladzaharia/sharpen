import type { JerseyHint } from "../core/jerseys";
import {
  leagueNumbers,
  namesOf,
  nextTeam,
  numberOf,
  sameNumber,
} from "../people/facts";
import { signInJersey } from "../sign-in-jersey";
import { currentRoster } from "../team/league/matching";

export type PlayerIdentity = {
  name: string;
  number: string;
  jersey?: JerseyHint;
  /** The number comes from a roster or was typed by someone else, and waits for its player. */
  unregistered?: true;
};

/** The registered player's own details, in this Workshop only. */
export function savedRegistration(sql: SqlStorage, discordId: string) {
  return sql
    .exec<{
      person_id: string;
      name: string | null;
      number: string | null;
      team_id: string | null;
      team_override: string | null;
      preferred_hollow: string | null;
      current_hollow: string | null;
      registered_at: number | null;
    }>(
      `SELECT p.id AS person_id, p.name, p.number, p.team_id, p.team_override, f.preferred_hollow, f.current_hollow, f.registered_at
       FROM profiles f JOIN people p ON p.id = f.person_id WHERE f.discord_id = ? AND p.merged_into IS NULL`,
      discordId,
    )
    .toArray()[0];
}

/** A team's number stands before the one the player typed, as in Stride. Where teams differ,
 * the number and the sweater are those of the next game. */
export function ownPlayerIdentity(
  sql: SqlStorage,
  actor: { id: string; name: string; roles?: readonly string[] },
  teamOn: boolean,
  now = Math.floor(Date.now() / 1000),
): PlayerIdentity | undefined {
  const row = savedRegistration(sql, actor.id);
  if (!row) return undefined;
  const teams = teamOn
    ? registrationTeams(sql, row.person_id, actor.roles ?? [])
    : [];
  const number = numberOf(sql, row.person_id, undefined, {
    teamOn,
    roles: actor.roles ?? [],
    now,
  });
  const ids = teams.map((team) => team.id);
  // Where the teams' numbers differ, the sweater is that of the next game.
  // The numbers compared are those numberOf compared: a team's, else the saved one.
  const worn = teams.flatMap((team) => team.numeral || row.number || []);
  const agreed = worn.every((one) => sameNumber(one, number));
  const next = agreed ? undefined : nextTeam(sql, ids, now);
  if (!row.name?.trim() && !number) return undefined;
  const jersey = signInJersey(sql, now, next ? [next] : ids);
  return {
    name:
      namesOf(sql, [row.person_id], { teamOn }).get(row.person_id) ??
      actor.name,
    number,
    ...(jersey && { jersey }),
    ...(row.registered_at === null && { unregistered: true }),
  };
}

export type Membership = { id: string; name: string; numeral: string };

/** Membership supplies identity even when a league player still needs Discord access. */
export function registrationTeams(
  sql: SqlStorage,
  personId: string | undefined,
  roles: readonly string[],
): Membership[] {
  const roster = personId ? currentRoster(sql, personId) : [];
  const league = personId
    ? leagueNumbers(sql, [personId]).get(personId)
    : undefined;
  const held = new Set(roles);
  const mapped = new Set(
    sql
      .exec<{ team_id: string; role_id: string }>(
        "SELECT team_id, role_id FROM team_roles",
      )
      .toArray()
      .filter((row) => held.has(row.role_id))
      .map((row) => row.team_id),
  );
  const manual = new Map(
    sql
      .exec<{ team_id: string; number: string }>(
        "SELECT tp.team_id, p.number FROM team_players tp JOIN people p ON p.id=tp.person_id WHERE tp.person_id=? AND p.merged_into IS NULL",
        personId ?? null,
      )
      .toArray()
      .map((row) => [row.team_id, row.number]),
  );
  return sql
    .exec<{ id: string; name: string }>(
      "SELECT id, name FROM teams WHERE archived_at IS NULL ORDER BY name, id",
    )
    .toArray()
    .flatMap((team) => {
      const rows = roster.filter((row) => row.team_id === team.id);
      if (!rows.length && !mapped.has(team.id) && !manual.has(team.id))
        return [];
      const numeral = league?.get(team.id) ?? manual.get(team.id) ?? "";
      return [{ ...team, numeral }];
    });
}

export function agreedNumber(numbers: string[]) {
  return numbers.every((number) => sameNumber(number, numbers[0] ?? ""))
    ? (numbers[0] ?? "")
    : "";
}
