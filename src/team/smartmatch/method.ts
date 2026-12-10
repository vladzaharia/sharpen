import type { LineupMethod } from "./engine";

type Sql = Pick<SqlStorage, "exec">;

/** What the clients say: "smart" is SmartMatch, "traditional" is the plain rank order. */
export type WireMethod = "smart" | "traditional";

export const wireOf = (method: LineupMethod): WireMethod =>
  method === "smartmatch" ? "smart" : "traditional";

/** The wire value as a method, or null for anything else. */
export const methodFromWire = (value: unknown): LineupMethod | null =>
  value === "smart"
    ? "smartmatch"
    : value === "traditional"
      ? "traditional"
      : null;

/** The team's method; SmartMatch until a Captain, Alternate or manager chooses one. */
export function methodOf(sql: Sql, teamId: string): LineupMethod {
  const row = sql
    .exec<{ method: LineupMethod }>(
      "SELECT method FROM team_lineup_method WHERE team_id = ?",
      teamId,
    )
    .toArray()[0];
  return row?.method ?? "smartmatch";
}

/**
 * Stores the team's method and audits the change (the method's name only). Choosing the one already in force
 * changes and audits nothing. The caller has checked who may; runs in the caller's transaction.
 */
export function storeMethod(
  sql: Sql,
  teamId: string,
  method: LineupMethod,
  by: string,
  now: number,
): boolean {
  const before = methodOf(sql, teamId);
  if (before === method) return false;
  sql.exec(
    "INSERT INTO team_lineup_method (team_id, method, set_by, set_at) VALUES (?, ?, ?, ?) ON CONFLICT (team_id) DO UPDATE SET method = excluded.method, set_by = excluded.set_by, set_at = excluded.set_at",
    teamId,
    method,
    by,
    now,
  );
  sql.exec(
    "INSERT INTO team_audit (team_id, person_id, subject, before, after, actor_id, at) VALUES (?, NULL, 'lineup-method', ?, ?, ?, ?)",
    teamId,
    wireOf(before),
    wireOf(method),
    by,
    now * 1000,
  );
  return true;
}
