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

export type LineupOptions = {
  method: LineupMethod;
  lineupEnabled: boolean;
  matchPositions: boolean;
};

/** Existing teams and teams without a saved choice keep their position-matched lineups. */
export function lineupOptions(sql: Sql, teamId: string): LineupOptions {
  const row = sql
    .exec<{
      method: LineupMethod;
      lineup_enabled: number;
      match_positions: number;
    }>(
      "SELECT method, lineup_enabled, match_positions FROM team_lineup_method WHERE team_id = ?",
      teamId,
    )
    .toArray()[0];
  return {
    method: row?.method ?? "smartmatch",
    lineupEnabled: row?.lineup_enabled !== 0,
    matchPositions: row?.match_positions !== 0,
  };
}

export const wireOptions = (options: LineupOptions) => ({
  ...options,
  method: wireOf(options.method),
});

/** A disabled lineup never asks skaters for positions. Goalie seats remain separate. */
export function usesPositions(sql: Sql, teamId: string) {
  const options = lineupOptions(sql, teamId);
  return options.lineupEnabled && options.matchPositions;
}

/** Patch only the submitted choices, so two devices changing different options cannot undo each other. */
export function parseOptions(
  before: LineupOptions,
  patch: Record<string, unknown>,
): LineupOptions | null {
  const { method, lineupEnabled, matchPositions } = patch;
  if (
    method === undefined &&
    lineupEnabled === undefined &&
    matchPositions === undefined
  )
    return null;
  const parsed = method === undefined ? before.method : methodFromWire(method);
  if (
    !parsed ||
    (lineupEnabled !== undefined && typeof lineupEnabled !== "boolean") ||
    (matchPositions !== undefined && typeof matchPositions !== "boolean")
  )
    return null;
  return {
    method: parsed,
    lineupEnabled: lineupEnabled ?? before.lineupEnabled,
    matchPositions: matchPositions ?? before.matchPositions,
  };
}

/** Called in the same transaction as the affected games. Audit just the choices that changed. */
export function storeOptions(
  sql: Sql,
  teamId: string,
  before: LineupOptions,
  after: LineupOptions,
  by: string,
  now: number,
): boolean {
  const changes = [
    ["lineup-method", wireOf(before.method), wireOf(after.method)],
    [
      "lineup-enabled",
      String(before.lineupEnabled),
      String(after.lineupEnabled),
    ],
    [
      "lineup-positions",
      String(before.matchPositions),
      String(after.matchPositions),
    ],
  ].filter(([, was, next]) => was !== next);
  if (!changes.length) return false;
  sql.exec(
    `INSERT INTO team_lineup_method (team_id, method, lineup_enabled, match_positions, set_by, set_at)
     VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (team_id) DO UPDATE SET method = excluded.method,
     lineup_enabled = excluded.lineup_enabled, match_positions = excluded.match_positions,
     set_by = excluded.set_by, set_at = excluded.set_at`,
    teamId,
    after.method,
    Number(after.lineupEnabled),
    Number(after.matchPositions),
    by,
    now,
  );
  for (const [subject, was, next] of changes)
    sql.exec(
      "INSERT INTO team_audit (team_id, person_id, subject, before, after, actor_id, at) VALUES (?, NULL, ?, ?, ?, ?, ?)",
      teamId,
      subject,
      was,
      next,
      by,
      now * 1000,
    );
  return true;
}
