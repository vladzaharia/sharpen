import { finishedGame } from "../smartmatch/evidence";
import { lineupSettings } from "../smartmatch/method";
import { assignedNumbers, linkedFixture } from "./identity";
import { disabledFactors } from "./preferences";
import { publishedReplay } from "./replay-parent";
import { validColor } from "./replay-print";
import { sameSession } from "./scrimmage-conflicts";
import { sweaterAgrees } from "./scrimmage-sweaters";
import { shiftAt } from "./study-shifts";

type Sql = Pick<SqlStorage, "exec">;
export type ReplayOverlap = {
  a: string;
  b: string;
  day: string;
  game: string;
  end: number;
  seconds: number;
  source: string;
  at: number;
};

// A chart and a second camera on the same session can both be present.
// Neither can silently overrule a conflicting number + color confirmation.
const sessionAgrees = `NOT EXISTS (
    SELECT 1 FROM hone_scrimmages s JOIN hone_scrimmage_colors c USING(team_id,local_date)
      JOIN hone_scrimmage_links l USING(team_id,local_date,number)
    WHERE ${sameSession} AND c.number=(n.number%100)
      AND ((l.person_id=n.person_id AND c.color<>n.number/100)
        OR (l.person_id<>n.person_id AND c.color=n.number/100))
  )`;

// Competitive receipts confirm the side and number. A separate, explicit
// match between both teams and the observed colors is required for the map.
// A conflicting measurement vetoes that number for this purpose only.
const contestColor =
  "CASE j.our_side WHEN 'home' THEN d.home_color ELSE d.away_color END";
const calendar = `SELECT d.source,d.id,g.id game,g.local_date day,j.ends_at stop,
      n.person_id person, n.number%100 jersey,
      (SELECT report FROM game_film WHERE game_id=g.id AND person_id=n.person_id) report,
      CASE WHEN j.kind='scrimmage' THEN n.number/100 ELSE ${contestColor} END color
    FROM hone_studies d JOIN hone_jobs j ON d.source='game-'||j.id AND j.team_id=d.team_id
      JOIN games g ON g.id=j.game_id JOIN valid n ON n.job=j.id AND n.goalie=0
    WHERE d.team_id=?1 AND d.status='ready' AND d.motion IS NOT NULL AND j.starts_at>=?2
      AND j.level='own' AND j.active=1 AND j.state='complete'
      AND ${publishedReplay("?3")} AND ${linkedFixture}
      AND json_type(j.coverage,'$.replay.mapped')='true'
      AND coalesce(json_type(j.coverage,'$.replay.master'),'false')='false'
      AND ((j.kind='scrimmage' AND ${sessionAgrees})
        OR (${finishedGame} AND d.home_color<>d.away_color
          AND d.home_color BETWEEN 1 AND 16 AND d.away_color BETWEEN 1 AND 16
          AND NOT EXISTS(
            SELECT 1 FROM hone_clips c JOIN hone_reads r ON r.clip=c.id
            WHERE c.job=j.id AND r.side=j.our_side AND r.jersey=n.number
              AND CASE WHEN json_valid(r.jersey_points)
                THEN json_extract(r.jersey_points,'$.color')<>${contestColor} ELSE 0 END
          )))`;

const charts = `SELECT d.source,d.id,f.game_id game,f.local_date day,f.ends_at stop,
      f.person_id person,f.number jersey,f.report,c.color
    FROM hone_studies d JOIN confirmed_scrimmage_film f
      ON d.source=f.game_id AND d.team_id=f.team_id
      JOIN hone_scrimmage_colors c ON c.team_id=f.team_id AND c.local_date=f.local_date AND c.number=f.number
    WHERE d.team_id=?1 AND d.status='ready' AND d.motion IS NOT NULL AND f.starts_at>=?2
      AND f.ends_at<=?3 AND f.ends_at>f.starts_at AND ${sweaterAgrees("f", "c.color")}`;

// Links made by themselves in a scrimmage change no lineup: that waits for a dated assignment by staff.
// Resolve identities at the instant of the draft. There are no people in the
// measurement cache, and no access to a clip, scout or practice as a fallback.
export function replayOverlaps(
  sql: Sql,
  teamId: string,
  gameId?: string,
): ReplayOverlap[] {
  const { honePlusEnabled, options } = lineupSettings(sql, teamId);
  if (
    !honePlusEnabled ||
    !options.lineupEnabled ||
    options.method !== "smartmatch"
  )
    return [];
  const disabled = disabledFactors(sql, teamId);
  if (disabled.includes("chemistry") || disabled.includes("video")) return [];
  const anchor = gameId
    ? sql
        .exec<{ clock: number; day: string }>(
          `SELECT starts_at clock, local_date day FROM games WHERE team_id=? AND id=? AND status='scheduled' AND ends_at>starts_at AND archived_at IS NULL`,
          teamId,
          gameId,
        )
        .toArray()[0]
    : { clock: Math.floor(Date.now() / 1000), day: "" };
  if (
    !anchor ||
    !sql
      .exec(
        "SELECT 1 FROM hone_studies WHERE team_id=? AND status='ready' AND motion IS NOT NULL LIMIT 1",
        teamId,
      )
      .toArray().length
  )
    return [];
  return sql
    .exec<ReplayOverlap & { color: number }>(
      `WITH valid AS MATERIALIZED (
     ${assignedNumbers()} AND j.team_id=?1 AND j.starts_at>=?2 AND j.ends_at<=?3 AND n.goalie=0 AND NOT (j.kind='scrimmage' AND n.sheet=1)
    ), owners AS (${charts} UNION ALL ${calendar}), players AS MATERIALIZED (
     SELECT * FROM owners WHERE day<>?4 AND person NOT IN (SELECT person_id FROM lineup_excluded)
       AND EXISTS (SELECT 1 FROM teams t WHERE t.id=?1 AND t.archived_at IS NULL)
     ), pair AS MATERIALIZED (
       SELECT d.id,q.value->>'$.a' first,q.value->>'$.b' second,q.value->>'$.color' color,
         q.value->>'$.seconds' seconds,q.value->>'$.at' moment
       FROM hone_studies d JOIN json_each(d.motion,'$.pairs') q
       WHERE d.id IN (SELECT id FROM players GROUP BY id HAVING count(*)>1)
     )
     SELECT min(l.person,r.person) a,max(l.person,r.person) b,l.day,l.game,l.stop AS end,p.seconds,
       l.source,p.moment AS at,p.color
     FROM pair p JOIN players l ON l.id=p.id AND l.jersey=p.first AND l.color=p.color
       JOIN players r ON r.id=p.id AND r.jersey=p.second AND r.color=p.color
     WHERE l.person<>r.person AND p.first<p.second AND ${shiftAt("l")} AND ${shiftAt("r")}
     GROUP BY l.id,p.first,p.second,p.color HAVING count(*)=1
     ORDER BY l.stop,l.game,l.source,a,b`,
      teamId,
      anchor.clock - 120 * 86400,
      anchor.clock,
      anchor.day,
    )
    .toArray()
    .filter(
      ({ color, at, seconds }) =>
        validColor(color) &&
        Number.isFinite(at) &&
        at >= 0 &&
        Number.isFinite(seconds) &&
        seconds > 0,
    )
    .map(({ color: _, ...row }) => row);
}
