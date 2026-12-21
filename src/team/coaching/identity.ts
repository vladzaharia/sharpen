import type { GameRow } from "../games";
import { attendanceAgrees } from "../smartmatch/evidence";
import { iceCameraSql, iceFixtureSql } from "./ice-sql";

import { chartAgrees, filmAgrees, sessionSweater } from "./scrimmage-conflicts";

// The evidence tables join on the same recording-local print key as replay.
// Competitive rows keep the original number. Only a confirmed own side can
// contribute there. Decode at the processor boundary, never in a SQL join.
/** The provider, coaching views and draft must agree on attendance even if
 * a jersey, a person link or the game sheet changes during processing. */
export const assignedNumbers = (jobs: "hone_jobs" | "recent" = "hone_jobs") =>
  `SELECT n.job,n.number+100*n.color AS number,n.person_id,n.goalie FROM hone_numbers n
    JOIN ${jobs} j ON j.id=n.job JOIN people p ON p.id=n.person_id
    LEFT JOIN attendance a ON a.game_id=j.game_id AND a.person_id=n.person_id
    WHERE n.disputed=0 AND p.merged_into IS NULL AND ${attendanceAgrees} AND ${sessionSweater} AND ${chartAgrees} AND ${filmAgrees}`;

type Sql = Pick<SqlStorage, "exec">;
export type OpponentKey = Pick<
  GameRow,
  | "provider"
  | "league_ref"
  | "season_ref"
  | "opponent_ref"
  | "opponent_team_id"
  | "opponent"
> &
  Partial<Pick<GameRow, "edited" | "source">>;

// A manual override can leave the old provider reference in the game. Never
// redirect the new name to that club, even before the next schedule sync.
export function opponentKey(g: OpponentKey) {
  const name = g.opponent.trim().toLowerCase();
  if (!name || /^(?:tbd|tba|unknown|n\/a|-+)$/.test(name)) return "";
  if (g.opponent_ref) {
    if (
      g.edited?.includes('"opponent"') ||
      !g.provider ||
      !g.league_ref ||
      !g.season_ref
    )
      return "";
    return JSON.stringify([
      g.provider,
      g.league_ref,
      g.season_ref,
      g.opponent_ref,
    ]);
  }
  if (g.opponent_team_id) return JSON.stringify(["club", g.opponent_team_id]);
  return g.source === "league" ? "" : JSON.stringify(["name", name]);
}

// Shared by the upcoming opponent lookup and all game-linked reads. The
// schedule can have a reference before the directory arrives. Once present,
// the directory must agree. A missing or ambiguous league ID is not a name ID.
const opponent = `CASE
  WHEN trim(g.opponent)='' OR lower(trim(g.opponent)) IN ('tbd','tba','unknown','n/a')
    OR trim(g.opponent,' -')='' OR g.opponent_team_id IS g.team_id THEN NULL
  WHEN g.opponent_ref IS NOT NULL THEN
    CASE WHEN trim(g.provider)<>'' AND trim(g.league_ref)<>'' AND trim(g.season_ref)<>''
      AND trim(g.opponent_ref)<>'' AND g.edited NOT LIKE '%"opponent"%'
      AND NOT EXISTS (SELECT 1 FROM league_teams d WHERE d.provider=g.provider AND d.league_ref=g.league_ref
        AND d.season_ref=g.season_ref AND d.league_team_ref=g.opponent_ref
        AND trim(d.name)<>trim(g.opponent) COLLATE NOCASE)
      AND NOT EXISTS (SELECT 1 FROM team_league_links l WHERE l.provider=g.provider AND l.league_ref=g.league_ref
        AND l.season_ref=g.season_ref AND l.league_team_ref=g.opponent_ref
        AND (l.team_id=g.team_id OR l.conflict IS NOT NULL OR (g.opponent_team_id IS NOT NULL AND l.team_id<>g.opponent_team_id)))
      THEN json_array(g.provider,g.league_ref,g.season_ref,g.opponent_ref) END
  WHEN g.opponent_team_id IS NOT NULL THEN
    (SELECT json_array('club',t.id) FROM teams t WHERE t.id=g.opponent_team_id AND t.archived_at IS NULL
      AND trim(t.name)=trim(g.opponent) COLLATE NOCASE)
  WHEN g.source='manual' THEN json_array('name',lower(trim(g.opponent)))
END`;

export { opponent as opponentSql };

export function resolvedOpponent(
  sql: Sql,
  game: Pick<GameRow, "id" | "team_id">,
) {
  return (
    sql
      .exec<{ id: string | null }>(
        `SELECT ${opponent} id FROM games g
    WHERE g.id=? AND g.team_id=? AND g.archived_at IS NULL AND g.status IN ('scheduled','final')
    AND g.kind IN ('game','playoff') AND g.ends_at>g.starts_at`,
        game.id,
        game.team_id,
      )
      .toArray()[0]?.id ?? ""
  );
}

/** Predicate for hone_jobs j LEFT JOIN games g ON g.id=j.game_id. The caller
 * selects the job lifecycle states and may additionally require a final. */
export const linkedFixture = `(
  (${iceFixtureSql} OR ${iceCameraSql}) OR
  (j.game_id IS NULL AND j.level IN ('medium','deep') AND j.our_side IS NULL
    AND j.kind IN ('game','playoff') AND j.home_ref<>j.away_ref
    AND trim(j.home_ref)<>'' AND trim(j.away_ref)<>'' AND trim(j.home_name)<>'' AND trim(j.away_name)<>''
    AND (j.ends_at IS NULL OR j.ends_at>j.starts_at))
  OR (j.level='own' AND g.id=j.game_id AND g.team_id=j.team_id AND g.archived_at IS NULL
    AND g.status IN ('scheduled','final') AND g.kind=j.kind AND g.starts_at=j.starts_at
    AND g.ends_at>g.starts_at AND (j.ends_at IS NULL OR g.ends_at=j.ends_at)
    AND (g.kind IN ('practice','scrimmage') OR (
      j.our_side IS NOT NULL AND (g.home IS NULL OR g.home=(j.our_side='home'))
      AND (CASE j.our_side WHEN 'home' THEN j.home_ref ELSE j.away_ref END)
        IN (j.team_id,json_array('local',j.team_id))
      AND trim(CASE j.our_side WHEN 'home' THEN j.away_name ELSE j.home_name END)=trim(g.opponent) COLLATE NOCASE
      AND (CASE j.our_side WHEN 'home' THEN j.away_ref ELSE j.home_ref END)=${opponent}
    )))
)`;

export function linked(sql: Sql, job: { id: string; team_id: string }) {
  return (
    sql
      .exec(
        `SELECT 1 FROM hone_jobs j LEFT JOIN games g ON g.id=j.game_id
    WHERE j.team_id=? AND j.id=? AND ${linkedFixture}`,
        job.team_id,
        job.id,
      )
      .toArray().length === 1
  );
}
