import { goaliesIn, registeredAnswers } from "../availability";
import { disabledFactors } from "../coaching/preferences";
import { MIN_CONNECTED_SECONDS } from "../coaching/study-motion";
import { type ReplayOverlap, replayOverlaps } from "../coaching/study-pairs";
import { suspendedAmong } from "../eligibility";
import { teamPlayerKinds } from "../positions";
import { attendanceAgrees, filmDateAgrees } from "./evidence";
import { pairKey } from "./rating";
import { overlap } from "./sources";

type Sql = Pick<SqlStorage, "exec">;
type Overlap = {
  a: string;
  b: string;
  end: number;
  won: number | null;
  scrimmage: number;
  seconds: number;
};

const MIN_SECONDS = 180;
const MIN_WINS = 2;
const BONUS_CAP = 0.06;
const SCRIMMAGE_BONUS = 0.005;
// Even four groups of five can use at most 40 links. Together those
// preferences stay below one reciprocal scrimmage bonus. A single link
// clears the positional engine's 1e-6 tolerance after its 0.1 multiplier.
const REPLAY_BONUS = 0.00005;

/** Resolve numbers within a single reviewed game. Take the smaller reciprocal
 * overlap and discard ambiguous jerseys, goalies and excluded players. */
export function filmOverlaps(sql: Sql, teamId: string, gameId?: string) {
  return sql
    .exec<Overlap>(
      `WITH reports AS (
       SELECT f.game_id, f.person_id, f.report, g.ends_at, g.kind='scrimmage' AS scrimmage,
         COALESCE(g.result = 'W', g.goals_for > g.goals_against) AS won,
         json_extract(f.report,'$.number') AS jersey,
         count(*) OVER (PARTITION BY f.game_id,json_extract(f.report,'$.number')) AS owners
       FROM games g JOIN game_film f ON f.game_id = g.id
       LEFT JOIN attendance a ON a.game_id=f.game_id AND a.person_id=f.person_id
       WHERE ${attendanceAgrees} AND g.team_id = ?1 AND ((g.status='final' AND g.kind IN ('game','playoff')) OR (g.kind='scrimmage' AND g.status IN ('scheduled','final')))
         AND g.archived_at IS NULL AND g.ends_at > g.starts_at AND json_valid(f.report) AND ${filmDateAgrees}
         AND (?2 IS NULL OR g.ends_at <= (
           SELECT starts_at FROM games WHERE id=?2 AND team_id=?1 AND archived_at IS NULL AND status='scheduled'
         ))
       UNION ALL
       SELECT game_id,person_id,report,ends_at,1,NULL,json_extract(report,'$.number'),1
       FROM confirmed_scrimmage_film f
       -- A roster match opens a personal report. Shared ice that changes
       -- automatic lineups still needs a dated staff assignment.
       WHERE team_id=?1 AND ends_at>starts_at AND (?2 IS NULL OR ends_at<=(
         SELECT starts_at FROM games WHERE id=?2 AND team_id=?1 AND archived_at IS NULL AND status='scheduled'
       ))
       AND EXISTS (SELECT 1 FROM hone_scrimmage_links l WHERE l.team_id=f.team_id AND l.local_date=f.local_date
         AND l.number=f.number AND l.person_id=f.person_id)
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
      gameId ?? null,
      MIN_SECONDS,
    )
    .toArray();
}

// Use the same skater pool for scoring and versioning, even before the
// builder supplies its (possibly smaller) set of automatic placements.
function availableSkaters(sql: Sql, teamId: string, gameId: string) {
  const replies = registeredAnswers(sql, gameId);
  const timings = new Map(replies.map((p) => [p.person_id, p.timing]));
  const inNet = goaliesIn(
    sql,
    gameId,
    new Set(timings.keys()),
    teamPlayerKinds(sql, teamId),
    replies,
  );
  for (const id of inNet) timings.delete(id);
  for (const id of suspendedAmong(sql, gameId, timings.keys()))
    timings.delete(id);
  return timings;
}

type Preference = { a: string; b: string; bonus: number; replay: boolean };
export type ReplayExample = {
  days: number;
  seconds: number;
  source: string;
  at: number;
};

// Keep the study clock's full precision until the final display total.
function summarize(
  days: ReadonlyMap<string, ReplayOverlap>,
): ReplayExample | undefined {
  let newest: ReplayOverlap | undefined;
  let micros = 0;
  for (const row of days.values()) {
    micros += Math.round(row.seconds * 1_000_000);
    if (!newest || row.end > newest.end) newest = row;
  }
  if (newest)
    return {
      days: days.size,
      seconds: Math.floor(micros / 1_000_000),
      source: newest.source,
      at: newest.at,
    };
}

/** Only the resulting pair preferences affect a draft. Never hash camera
 * IDs, timestamps or extra seconds after the observation floor is met. */
export function filmPreferences(
  sql: Sql,
  teamId: string,
  gameId?: string,
  report?: {
    wanted: ReadonlySet<string>;
    examples: Map<string, ReplayExample>;
    corroborating?: Map<string, ReplayExample>;
  },
) {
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
  for (const { a, b, won, scrimmage, seconds } of filmOverlaps(
    sql,
    teamId,
    gameId,
  )) {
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
  const preferences: Preference[] = [];
  for (const { a, b, games, sessions, wins, seconds } of totals.values()) {
    // Before there are game outcomes, repeated scrimmages indicate familiarity only.
    const familiarity = games === 0 && sessions >= 2;
    if (!familiarity && (wins < MIN_WINS || wins * 2 <= games)) continue;
    const bonus = familiarity
      ? SCRIMMAGE_BONUS
      : BONUS_CAP * Math.min(1, seconds / 900);
    preferences.push({ a, b, bonus, replay: false });
  }

  // Connected sightings establish familiarity only. Never add cameras or
  // partial observations together, rescue a losing record, or count a pair
  // twice when its reciprocal reports already supply the preference.
  const observations = new Map<
    string,
    {
      a: string;
      b: string;
      days: Map<string, ReplayOverlap>;
      games: Set<string>;
    }
  >();
  for (const row of replayOverlaps(sql, teamId, gameId)) {
    const { a, b, day, game, seconds } = row;
    if (seconds < MIN_CONNECTED_SECONDS || game === gameId) continue;
    const key = pairKey("F", a, b);
    const reports = totals.get(key);
    // A pair already credited from two reciprocal scrimmage charts can
    // still have a watchable example. Keep that proof out of the scores.
    if (
      reports &&
      (reports.games || (reports.sessions >= 2 && !report?.corroborating))
    )
      continue;
    const pair = observations.get(key) ?? {
      a,
      b,
      days: new Map<string, ReplayOverlap>(),
      games: new Set<string>(),
    };
    // Use the supplied fixture date even when play crosses UTC midnight.
    const prior = pair.days.get(day);
    if (
      !prior ||
      seconds > prior.seconds ||
      (seconds === prior.seconds && row.end > prior.end)
    )
      pair.days.set(day, row);
    pair.games.add(game);
    observations.set(key, pair);
  }
  const repeated = [...observations.values()].filter(
    (p) => p.days.size >= 2 && p.games.size >= 2,
  );
  if (repeated.length) {
    const timings = gameId ? availableSkaters(sql, teamId, gameId) : null;
    for (const { a, b, days } of repeated) {
      if (timings) {
        const left = timings.get(a),
          right = timings.get(b);
        if (!left || !right || !overlap(left, right)) continue;
      }
      const key = pairKey("F", a, b);
      const credited = (totals.get(key)?.sessions ?? 0) >= 2;
      if (!credited)
        preferences.push({ a, b, bonus: REPLAY_BONUS, replay: true });
      if (report?.wanted.has(a) && report.wanted.has(b)) {
        const example = summarize(days);
        if (example)
          (credited ? report.corroborating : report.examples)?.set(
            key,
            example,
          );
      }
    }
  }
  return preferences.sort(
    (x, y) => x.a.localeCompare(y.a) || x.b.localeCompare(y.b),
  );
}

export function withFilm(
  sql: Sql,
  teamId: string,
  gameId: string,
  base: Record<string, number>,
  wanted: ReadonlySet<string>,
  positional: boolean,
  examples?: Map<string, ReplayExample>,
  corroborating?: Map<string, ReplayExample>,
) {
  // The supplied base can itself contain familiarity costs.
  if (disabledFactors(sql, teamId).includes("chemistry")) return {};
  const scores = { ...base };
  const report = examples ? { wanted, examples, corroborating } : undefined;
  for (const { a, b, bonus } of filmPreferences(sql, teamId, gameId, report)) {
    if (!wanted.has(a) || !wanted.has(b)) continue;
    // Numbered lines add the F and D scores, so count the bonus only once.
    for (const role of ["F", "D"] as const) {
      const key = pairKey(role, a, b);
      scores[key] = (scores[key] ?? 0) + bonus / (positional ? 1 : 2);
    }
  }
  return scores;
}
