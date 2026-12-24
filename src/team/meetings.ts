type Sql = Pick<SqlStorage, "exec">;

/** A finished game against the same opponent, ours first. */
export type Meeting = {
  id: string;
  startsAt: number;
  timeZone: string;
  goalsFor: number;
  goalsAgainst: number;
  decidedIn: string | null;
  status: string;
  result: string | null;
};

const MOST = 3;

/** This team's last finals against a game's opponent, newest first: by the league's
 * team or by one of our own server's teams, never by a name that only looks the same. */
export function meetingsOf(
  sql: Sql,
  game: Record<string, SqlStorageValue>,
): Meeting[] {
  const league = game.provider && game.league_ref && game.opponent_ref;
  if (!league && !game.opponent_team_id) return [];
  return sql
    .exec<Meeting>(
      `SELECT id, starts_at AS startsAt, time_zone AS timeZone,
         goals_for AS goalsFor, goals_against AS goalsAgainst, decided_in AS decidedIn,
         status, result
       FROM games
       WHERE team_id = ? AND id <> ? AND starts_at < ? AND archived_at IS NULL
         AND status IN ('final', 'forfeit') AND goals_for IS NOT NULL AND goals_against IS NOT NULL
         AND ${
           league
             ? "provider = ? AND league_ref = ? AND opponent_ref = ?"
             : "opponent_team_id = ?"
         }
       ORDER BY starts_at DESC, id LIMIT ${MOST}`,
      game.team_id ?? null,
      game.id ?? null,
      game.starts_at ?? null,
      ...(league
        ? [
            game.provider ?? null,
            game.league_ref ?? null,
            game.opponent_ref ?? null,
          ]
        : [game.opponent_team_id ?? null]),
    )
    .toArray();
}
