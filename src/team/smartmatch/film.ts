import { lineupSettings } from "./method";
import { pairKey } from "./rating";

type Sql = Pick<SqlStorage, "exec">;
type Overlap = {
  a: string;
  b: string;
  end: number;
  won: number;
  scrimmage: number;
  seconds: number;
};

const MIN_SECONDS = 180;
const MIN_WINS = 2;
const BONUS_CAP = 0.06;

export function usesFilm(sql: Sql, teamId: string) {
  const { honePlusEnabled, options } = lineupSettings(sql, teamId);
  return honePlusEnabled && options.method === "smartmatch";
}

/** Resolve numbers within a single reviewed game. Take the smaller reciprocal
 * overlap and discard ambiguous jerseys, goalies and excluded players. */
export function filmOverlaps(sql: Sql, teamId: string) {
  return sql
    .exec<Overlap>(
      `WITH reports AS (
       SELECT f.game_id, f.person_id, f.report, g.ends_at, g.kind='scrimmage' AS scrimmage,
         COALESCE(g.result = 'W', g.goals_for > g.goals_against) AS won,
         json_extract(f.report,'$.number') AS jersey,
         count(*) OVER (PARTITION BY f.game_id,json_extract(f.report,'$.number')) AS owners
       FROM games g JOIN game_film f ON f.game_id = g.id
       WHERE g.team_id = ? AND ((g.status='final' AND g.kind IN ('game','playoff')) OR (g.kind='scrimmage' AND g.status IN ('scheduled','final')))
         AND g.archived_at IS NULL AND g.ends_at > g.starts_at AND json_valid(f.report)
     ), sightings AS (
       SELECT r.game_id,r.person_id,r.jersey,r.ends_at,r.won,r.scrimmage, json_extract(p.value,'$.number') AS partner,
         json_extract(p.value,'$.seconds') AS seconds
       FROM reports r JOIN json_each(r.report,'$.partners') p
       WHERE r.owners = 1 AND (r.scrimmage OR r.won IS NOT NULL) AND json_extract(r.report,'$.role') = 'skater'
         AND r.person_id NOT IN (SELECT person_id FROM lineup_excluded)
         AND json_extract(p.value,'$.seconds') BETWEEN ? AND json_extract(r.report,'$.seconds')
     )
     SELECT l.person_id AS a, r.person_id AS b, l.ends_at AS end, l.won,l.scrimmage,
       min(l.seconds,r.seconds) AS seconds
     FROM sightings l JOIN sightings r ON l.game_id = r.game_id AND l.person_id < r.person_id
       AND l.jersey = r.partner AND r.jersey = l.partner
     GROUP BY l.game_id,l.person_id,r.person_id HAVING count(*) = 1
     ORDER BY l.game_id,l.person_id,r.person_id`,
      teamId,
      MIN_SECONDS,
    )
    .toArray();
}

/** A small familiarity preference in winning games. Individual goal totals cannot identify shared goals. */
export function withFilm(
  sql: Sql,
  teamId: string,
  gameId: string,
  base: Record<string, number>,
  wanted: ReadonlySet<string>,
  positional: boolean,
) {
  const draft = sql
    .exec<{ starts_at: number }>(
      "SELECT starts_at FROM games WHERE team_id = ? AND id = ?",
      teamId,
      gameId,
    )
    .toArray()[0];
  if (!draft) return base;
  const totals = new Map<
    string,
    {
      a: string;
      b: string;
      games: number;
      sessions: number;
      wins: number;
      seconds: number;
    }
  >();
  for (const { a, b, end, won, scrimmage, seconds } of filmOverlaps(
    sql,
    teamId,
  )) {
    if (end > draft.starts_at || !wanted.has(a) || !wanted.has(b)) continue;
    const key = pairKey("F", a, b);
    const pair = totals.get(key) ?? {
      a,
      b,
      games: 0,
      sessions: 0,
      wins: 0,
      seconds: 0,
    };
    if (scrimmage) {
      pair.sessions++;
      totals.set(key, pair);
      continue;
    }
    pair.games++;
    if (won) {
      pair.wins++;
      pair.seconds += seconds;
    }
    totals.set(key, pair);
  }
  const scores = { ...base };
  for (const { a, b, games, sessions, wins, seconds } of totals.values()) {
    // Before there are game outcomes, repeated scrimmages indicate familiarity only.
    const familiarity = games === 0 && sessions >= 2;
    if (!familiarity && (wins < MIN_WINS || wins * 2 <= games)) continue;
    // Numbered lines add the F and D scores, so count the bonus only once.
    const bonus =
      (familiarity ? 0.005 : BONUS_CAP * Math.min(1, seconds / 900)) /
      (positional ? 1 : 2);
    for (const role of ["F", "D"] as const) {
      const key = pairKey(role, a, b);
      scores[key] = (scores[key] ?? 0) + bonus;
    }
  }
  return scores;
}
