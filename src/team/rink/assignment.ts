import { rinkGuideFor } from "../../core/rink-guides";

/** A sticky match can survive a move to another facility. A known conflict
 * rules out that room. Venue aliases and small time changes do not. */
export function postedRoom(
  gameRink: string,
  eventRink: string | null,
  sheet: string | null,
  raw: string | null,
) {
  const label = raw?.trim();
  if (!label) return null;
  const [venue, surface] = gameRink.split(",");
  const game = rinkGuideFor(gameRink) ?? rinkGuideFor(venue, surface);
  const event = rinkGuideFor(eventRink, sheet);
  return game && event && game.id !== event.id ? null : label;
}

/** A review can only act on this team's currently posted room. */
export function currentPosting(
  sql: Pick<SqlStorage, "exec">,
  gameId: string,
  teamId?: string | null,
) {
  const row = sql
    .exec<{
      game_rink: string;
      rink: string;
      sheet: string;
      locker_room: string | null;
    }>(
      `SELECT g.rink AS game_rink, e.rink, e.sheet, e.locker_room
       FROM games g JOIN game_rink_events e ON e.game_id=g.id AND e.team_id=g.team_id
      WHERE g.id=?1 AND (?2 IS NULL OR g.team_id=?2) AND g.archived_at IS NULL AND e.gone_at IS NULL`,
      gameId,
      teamId ?? null,
    )
    .toArray()[0];
  return row
    ? postedRoom(row.game_rink, row.rink, row.sheet, row.locker_room)
    : null;
}
