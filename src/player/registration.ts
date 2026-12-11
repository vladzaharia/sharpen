import { currentRoster } from "../team/league/matching";

export type PlayerIdentity = { name: string; number: string };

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
  actor: { id: string; name: string },
  teamOn: boolean,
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
  return { name: row.name?.trim() || actor.name, number };
}
