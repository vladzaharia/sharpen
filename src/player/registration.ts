import type { JerseyHint } from "../core/jerseys";
import { signInJersey } from "../sign-in-jersey";
import { currentRoster } from "../team/league/matching";

export type PlayerIdentity = {
  name: string;
  number: string;
  jersey?: JerseyHint;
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

/** The number on a server-wide surface must agree across the player's current linked teams. */
export function ownPlayerIdentity(
  sql: SqlStorage,
  actor: { id: string; name: string; roles?: readonly string[] },
  teamOn: boolean,
  now = Math.floor(Date.now() / 1000),
): PlayerIdentity | undefined {
  const row = savedRegistration(sql, actor.id);
  if (!row) return undefined;
  const numbers = new Set(
    [
      row.number,
      ...(teamOn
        ? currentRoster(sql, row.person_id).map((r) => r.roster_number)
        : []),
    ].filter(
      (number): number is string =>
        typeof number === "string" && /^\d{1,2}$/.test(number),
    ),
  );
  const number = numbers.size === 1 ? ([...numbers][0] ?? "") : "";
  if (!row.name?.trim() && !number) return undefined;
  const teams = teamOn
    ? registrationTeams(sql, row.person_id, actor.roles ?? []).map((t) => t.id)
    : [];
  const jersey = signInJersey(sql, now, teams);
  return {
    name: row.name?.trim() || actor.name,
    number,
    ...(jersey && { jersey }),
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
      const numbers = rows
        .map((row) => row.roster_number)
        .filter((number) => /^\d{1,2}$/.test(number));
      const numeral = numbers.length
        ? agreedNumber(numbers)
        : (manual.get(team.id) ?? "");
      return [{ ...team, numeral }];
    });
}

export function agreedNumber(numbers: string[]) {
  return numbers.every((number) => number === numbers[0])
    ? (numbers[0] ?? "")
    : "";
}
