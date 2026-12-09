import { answersFor } from "./availability";
import { teamMemberIds } from "./card";

type Sql = SqlStorage;

/** A player is nudged at most once in 12 hours, whoever sends it (design 8.6). */
export const NUDGE_COOLDOWN = 12 * 60 * 60;

/** When each person was last nudged for a game, in seconds. */
export function lastNudges(sql: Sql, gameId: string): Map<string, number> {
  return new Map(
    sql
      .exec<{ person_id: string; at: number }>(
        "SELECT person_id, MAX(at) AS at FROM nudges WHERE game_id = ? GROUP BY person_id",
        gameId,
      )
      .toArray()
      .map((row) => [row.person_id, row.at]),
  );
}

/** The team's people a nudge can reach: no reply or Maybe, with a Discord account. */
export function nudgeable(sql: Sql, gameId: string, teamId: string): string[] {
  const answered = new Map(
    answersFor(sql, gameId).map((row) => [row.person_id, row.status]),
  );
  const accounts = new Set(
    sql
      .exec<{ person_id: string }>("SELECT person_id FROM profiles")
      .toArray()
      .map((row) => row.person_id),
  );
  return teamMemberIds(sql, teamId).filter(
    (id) => accounts.has(id) && (answered.get(id) ?? "maybe") === "maybe",
  );
}

export type NudgeResult = {
  /** Recorded now; these are the people the nudge message goes to. */
  sent: string[];
  /** Skipped: nudged within the cooldown, or no longer a player a nudge reaches. */
  skipped: string[];
};

/**
 * Records a Captain's or Alternate's nudge and enforces the cooldown per player.
 * Runs in the caller's transaction; the message itself is the notice seam (`nudge-notice.ts`).
 */
export function recordNudges(
  sql: Sql,
  now: number,
  input: { gameId: string; teamId: string; personIds: string[]; by: string },
): NudgeResult {
  const reachable = new Set(nudgeable(sql, input.gameId, input.teamId));
  const last = lastNudges(sql, input.gameId);
  const result: NudgeResult = { sent: [], skipped: [] };
  for (const id of new Set(input.personIds)) {
    const before = last.get(id);
    if (
      !reachable.has(id) ||
      (before !== undefined && now - before < NUDGE_COOLDOWN)
    ) {
      result.skipped.push(id);
      continue;
    }
    sql.exec(
      "INSERT OR IGNORE INTO nudges (game_id, person_id, at, by) VALUES (?, ?, ?, ?)",
      input.gameId,
      id,
      now,
      input.by,
    );
    result.sent.push(id);
  }
  return result;
}
