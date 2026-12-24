/**
 * How many were In at 6 PM team time the evening before each game. One count
 * per game, written as the time comes and never looked up afterwards, so a game
 * from before this has none.
 */
import { Temporal } from "@js-temporal/polyfill";
import type { Core } from "../core/module";
import { seated } from "./availability";
import { tableExists } from "./games";
import { onGameMerged } from "./league/game-merged";

type Sql = Pick<SqlStorage, "exec">;

const HOUR = 18;
/** A late alarm still counts until midnight. */
const GRACE = 6 * 3600;

/** 6 PM the evening before a game's date, in seconds. */
export const eveningBefore = (localDate: string, zone: string) =>
  Temporal.PlainDate.from(localDate)
    .subtract({ days: 1 })
    .toZonedDateTime({ timeZone: zone, plainTime: { hour: HOUR } })
    .epochMilliseconds / 1000;

const zoneOf = (core: Core) =>
  core.storage.kv.get<{ timeZone?: string }>("settings")?.timeZone ||
  "America/Los_Angeles";

/** Games still to come with no count for the date they are now on. */
function uncounted(sql: Sql, now: number) {
  // A Workshop part-way through its upgrade still wakes.
  if (!tableExists(sql, "game_evening_counts")) return [];
  return sql
    .exec<{ id: string; team_id: string; local_date: string }>(
      `SELECT g.id, g.team_id, g.local_date FROM games g
       LEFT JOIN game_evening_counts c ON c.game_id = g.id AND c.local_date = g.local_date
       WHERE g.status = 'scheduled' AND g.archived_at IS NULL AND g.kind IN ('game','playoff')
         AND g.starts_at > ? AND c.game_id IS NULL
       ORDER BY g.local_date, g.starts_at`,
      now,
    )
    .toArray();
}

// The survivor's count stays; the other's is taken where it has none for its date.
onGameMerged(
  "game_evening_counts",
  (sql, from, to) => {
    sql.exec(
      `DELETE FROM game_evening_counts WHERE game_id = ?
         AND local_date IS NOT (SELECT local_date FROM games WHERE id = ?)
         AND EXISTS (SELECT 1 FROM game_evening_counts o JOIN games g ON g.id = ?
           WHERE o.game_id = ? AND o.local_date = g.local_date)`,
      to,
      to,
      to,
      from,
    );
    sql.exec(
      "UPDATE OR IGNORE game_evening_counts SET game_id = ? WHERE game_id = ?",
      to,
      from,
    );
    sql.exec("DELETE FROM game_evening_counts WHERE game_id = ?", from);
  },
  { tables: ["game_evening_counts"] },
);

export function countEvenings(core: Core, now: number) {
  const { sql } = core.storage;
  const zone = zoneOf(core);
  for (const game of uncounted(sql, now)) {
    const due = eveningBefore(game.local_date, zone);
    if (now < due || now >= due + GRACE) continue;
    sql.exec(
      `INSERT INTO game_evening_counts (game_id, team_id, local_date, count, at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (game_id) DO UPDATE SET local_date = excluded.local_date, count = excluded.count, at = excluded.at`,
      game.id,
      game.team_id,
      game.local_date,
      seated(sql, game.id).size,
      now,
    );
  }
}

/** The next count, in milliseconds. */
export function eveningWake(core: Core, now: number): number[] {
  const zone = zoneOf(core);
  for (const game of uncounted(core.storage.sql, now)) {
    const due = eveningBefore(game.local_date, zone);
    if (now < due + GRACE) return [Math.max(due, now) * 1000];
  }
  return [];
}
