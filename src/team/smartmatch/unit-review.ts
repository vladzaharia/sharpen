import { answersFor, goaliesIn, seated } from "../availability";
import { jobKey } from "../coaching/evidence";
import { assignedNumbers, linkedFixture } from "../coaching/identity";
import { disabledFactors } from "../coaching/preferences";
import type { Metric } from "../coaching/topics";
import { slotLine } from "../lineup-slots";
import { teamPlayerKinds } from "../positions";
import { SMARTMATCH_GENERATOR, type SmartInput } from "./engine";
import { finishedGame } from "./evidence";
import { lineupSettings } from "./method";
import type { DraftProjection } from "./projection";
import {
  type Comparison,
  compareSupported,
  groupOf,
  type Seat,
  validShape,
} from "./ranking";
import { overlap } from "./sources";

type Sql = Pick<SqlStorage, "exec">;
type Example = { clip: string; game: string; at: number };
export type UnitReview = {
  slots: string[];
  key: Metric;
  games: number;
  hits: number;
  seen: number;
  unclear: number;
  example?: Example;
  contrast?: Example;
};
type Reviews = {
  current: UnitReview[];
  alternative?: {
    change: Comparison;
    review: UnitReview;
    related?: UnitReview[];
  };
  standard?: UnitReview[];
};
type Read = Example & {
  job: string;
  source: string;
  players: string;
  key: Metric;
  observed: number | null;
  score: number;
  playable: number;
};

// Keep the same clip-wide veto as coaching/evidence.facts. No other read
// on this clip may have lost its assignment, even after a correction.
// Neither a single actor nor a nearby observation can establish a unit.
const members = (alias: "r" | "x") =>
  `json_each(CASE WHEN json_valid(${alias}.unit) THEN ${alias}.unit END)`;

// Stay within the staff report's 60-job window. Link only to readings
// guaranteed to fit its 10-game and 16,000-row limits. Older evidence
// can still be counted. Only the sizes of unrelated jobs are needed.
function decisions(sql: Sql, teamId: string, starts: number, now: number) {
  return sql
    .exec<Read>(
      `WITH listed AS MATERIALIZED (
      SELECT j.id,j.game_id,j.fixture,j.kind,j.starts_at,j.request,j.our_side,g.ends_at-j.starts_at duration,
        (j.level='own' AND ${finishedGame} AND g.ends_at<=?3) competitive
      FROM hone_jobs j LEFT JOIN games g ON g.id=j.game_id
      WHERE j.team_id=?1 AND j.state='complete' AND j.active=1
        AND j.starts_at BETWEEN ?2 AND ?3 AND ${linkedFixture}
      ORDER BY j.starts_at DESC,j.id DESC LIMIT 60
    ), recent AS MATERIALIZED (
      SELECT * FROM (
        SELECT *,row_number() OVER chronology recency,
          sum(competitive) OVER (PARTITION BY starts_at) recordings,
          sum(competitive) OVER (PARTITION BY fixture) versions,
          sum((SELECT count(*) FROM hone_clips c JOIN hone_reads r ON r.clip=c.id
            WHERE c.job=listed.id)) OVER chronology reads
        FROM listed WINDOW chronology AS (ORDER BY starts_at DESC,id DESC)
      ) WHERE competitive AND recordings=1 AND versions=1
    ), valid AS MATERIALIZED (
      ${assignedNumbers("recent")} AND n.goalie=0
        AND n.person_id NOT IN (SELECT person_id FROM lineup_excluded)
    ), invalid AS MATERIALIZED (
      SELECT x.clip FROM recent j JOIN hone_clips c ON c.job=j.id JOIN hone_reads x ON x.clip=c.id
      LEFT JOIN valid n ON n.job=j.id AND n.number=x.jersey
      LEFT JOIN ${members("x")} m
      LEFT JOIN valid v ON v.job=j.id AND v.number=m.value
      WHERE (x.jersey IS NOT NULL AND n.person_id IS NULL)
        OR (x.unit IS NOT NULL AND (x.side<>j.our_side OR m.type<>'integer' OR v.person_id IS NULL))
    )
    SELECT j.game_id game,j.id job,c.id clip,c.source,r.at,r.metric key,c.score,
      (c.expires>?3 AND j.recency<=10 AND j.reads<=16000
        AND NOT EXISTS (
          SELECT 1 FROM hone_clips p JOIN hone_reads x ON x.clip=p.id
          WHERE p.job=j.id AND x.side=j.our_side AND x.jersey IS NOT NULL
            AND (p.id=c.id OR (x.at>=c.start AND x.at<c.end))
        )) playable,
      CASE WHEN r.observed IN (0,1) AND r.confidence BETWEEN 0.85 AND 1 THEN r.observed END observed,
      json_group_array(v.person_id ORDER BY v.person_id) players
    FROM recent j JOIN hone_clips c ON c.job=j.id JOIN hone_reads r ON r.clip=c.id
      JOIN ${members("r")} m JOIN valid v ON v.job=j.id AND v.number=m.value
    WHERE r.side=j.our_side AND r.unit IS NOT NULL AND c.angle='rink' AND c.score BETWEEN 75 AND 100
      AND r.metric IN ('retrieval','support','press1','press2','finish')
      AND c.start>=0 AND c.end<=j.duration AND c.end<=c.start+60 AND r.at>=c.start AND r.at<c.end
      AND CASE WHEN json_valid(r.unit) THEN json_array_length(r.unit) BETWEEN 2 AND 5 END
      AND c.id NOT IN (SELECT clip FROM invalid)
    GROUP BY c.id,r.metric HAVING count(DISTINCT v.person_id)=count(*)
      AND (r.jersey IS NULL OR max(v.number=r.jersey))
    ORDER BY j.starts_at DESC,r.at,c.id`,
      teamId,
      starts - 90 * 86400,
      now,
    )
    .toArray();
}

// Keep counts for an independently reviewed unit, but never use the
// lineup to play footage of a private decision, including another angle.
const playable = (row: Read) =>
  row.playable && jobKey(row.clip) && jobKey(row.job) && jobKey(row.source);
// Reads are in ascending decision order within each game.
const sameAttempt = (first: Read, next: Read) =>
  first.game === next.game &&
  Math.round(next.at * 1e6) - Math.round(first.at * 1e6) < 2_000_000;

function summarize(slots: string[], rows: Read[]) {
  const first = rows[0];
  if (!first) return;
  const games = new Set<string>();
  const successes = new Set<string>();
  let hits = 0,
    seen = 0,
    unclear = 0;
  let yes: Read | undefined, no: Read | undefined;
  // A second camera or wearer on the same attempt is not a second chance.
  // Keep a disagreement as one unclear chance on the original game clock.
  for (let i = 0; i < rows.length; ) {
    const row = rows[i++];
    if (!row) break;
    let result = row.observed;
    let marker = playable(row) ? row : undefined;
    while (i < rows.length) {
      const next = rows[i];
      if (!next || !sameAttempt(row, next)) break;
      if (next.observed !== result) result = null;
      if (playable(next) && (!marker || next.score > marker.score))
        marker = next;
      i++;
    }
    if (result === null) {
      unclear++;
      continue;
    }
    games.add(row.game);
    seen++;
    if (result === 1) {
      hits++;
      successes.add(row.game);
      if (marker && (!yes || marker.score > yes.score)) yes = marker;
    } else if (marker && (!no || marker.score > no.score)) no = marker;
  }
  // Require four classified opportunities across two games and at least
  // 80% classified. An unclear-only appearance is not a supporting game.
  if (games.size < 2 || seen < 4 || 4 * unclear > seen) return;
  const link = ({ clip, game, at }: Read): Example => ({ clip, game, at });
  const review: UnitReview = {
    slots,
    key: first.key,
    games: games.size,
    hits,
    seen,
    unclear,
    ...(yes && { example: link(yes) }),
    ...(no && { contrast: link(no) }),
  };
  // A proposed reunion needs positive evidence on two dates, two thirds
  // of known outcomes and a majority even counting all unknowns against it.
  const positive =
    successes.size >= 2 && hits * 3 >= seen * 2 && hits * 2 > seen + unclear;
  return { review, positive };
}

const together = (slots: string[]) => new Set(slots.map(slotLine)).size === 1;

/** Only called for the coaching seat's validated, current draft. The exact
 * cooperating skaters may form part of a longer line. Never attribute their
 * result to another teammate, a subset, or an individual role. */
export function reviewUnits(
  sql: Sql,
  teamId: string,
  gameId: string,
  now: number,
  slots: Seat[],
  projection: DraftProjection,
  levels: SmartInput["levels"],
  pairs: SmartInput["pairs"],
  standard?: Comparison | null,
): Reviews {
  const current: UnitReview[] = [];
  const { options, honePlusEnabled } = lineupSettings(sql, teamId);
  if (
    !honePlusEnabled ||
    !options.lineupEnabled ||
    options.method !== "smartmatch" ||
    projection.gameId !== gameId ||
    options.matchPositions !== projection.positional ||
    !validShape(slots, projection.positional) ||
    projection.disabled?.includes("video") ||
    disabledFactors(sql, teamId).includes("video")
  )
    return { current };
  const target = sql
    .exec<{ starts_at: number }>(
      `SELECT g.starts_at FROM games g JOIN teams t ON t.id=g.team_id
      JOIN rosters r ON r.game_id=g.id AND r.paused=0 AND r.generator=?
      WHERE g.id=? AND g.team_id=? AND g.kind IN ('game','playoff') AND g.status='scheduled'
        AND g.starts_at>? AND g.ends_at>g.starts_at AND g.archived_at IS NULL AND t.archived_at IS NULL`,
      SMARTMATCH_GENERATOR,
      gameId,
      teamId,
      now,
    )
    .toArray()[0];
  if (!target) return { current };

  const skaters = new Map(
    slots.flatMap((s) =>
      s.personId && s.position !== "G" ? [[s.personId, s] as const] : [],
    ),
  );
  if (skaters.size < 2) return { current };
  const groups = new Map<string, Read[]>();
  const all = decisions(sql, teamId, target.starts_at, now);
  // Pressure belongs to the exit. Another angle may identify a different
  // subset of skaters. Mark *every* conflicting read, including a burst
  // of several one-pressure reads before a single two-pressure read.
  for (const direction of [1, -1]) {
    const last = new Map<Metric, Read>();
    for (
      let i = direction > 0 ? 0 : all.length - 1;
      i >= 0 && i < all.length;
      i += direction
    ) {
      const row = all[i];
      if (!row || (row.key !== "press1" && row.key !== "press2")) continue;
      const other = last.get(row.key === "press1" ? "press2" : "press1");
      if (
        other &&
        (direction > 0 ? sameAttempt(other, row) : sameAttempt(row, other))
      )
        row.observed = null;
      last.set(row.key, row);
    }
  }
  for (const row of all) {
    const key = JSON.stringify([row.players, row.key]);
    const rows = groups.get(key) ?? [];
    rows.push(row);
    groups.set(key, rows);
  }
  if (!groups.size) return { current };
  const eligible = seated(sql, gameId);
  const answers = answersFor(sql, gameId);
  const inNet = new Set(
    goaliesIn(sql, gameId, eligible, teamPlayerKinds(sql, teamId), answers),
  );
  const reply = (id: string) =>
    projection.availability.find((p) => p.id === id);
  const timing = (id: string) => reply(id)?.timing ?? "on_time";
  for (const id of skaters.keys()) {
    const a = answers.find((row) => row.person_id === id);
    if (
      !eligible.has(id) ||
      inNet.has(id) ||
      a?.timing !== timing(id) ||
      (a.timing !== "on_time" &&
        a.running_late_minutes !== (reply(id)?.lateMinutes ?? null))
    )
      return { current };
  }
  const split: { review: UnitReview; positive: boolean }[] = [];
  for (const rows of groups.values()) {
    const first = rows[0];
    if (!first || rows.length < 4) continue;
    const ids = JSON.parse(first.players) as string[];
    const places = ids.flatMap((id) => skaters.get(id) ?? []);
    if (
      places.length !== ids.length ||
      new Set(ids).size !== ids.length ||
      new Set(places.map(groupOf)).size !== 1 ||
      ids.some((a, i) =>
        ids.slice(i + 1).some((b) => !overlap(timing(a), timing(b))),
      )
    )
      continue;
    const result = summarize(places.map((s) => s.slot).sort(), rows);
    if (!result) continue;
    if (together(result.review.slots)) current.push(result.review);
    else split.push(result);
  }
  if (!split.length) return { current };
  // An excluded skater may still have a place in the draft. Don't move
  // them as the other half of an exchange based on a teammate's film.
  const excluded = new Set(
    sql
      .exec<{ person_id: string }>(
        "SELECT person_id FROM lineup_excluded WHERE person_id IN (SELECT value FROM json_each(?))",
        JSON.stringify([...skaters.keys()]),
      )
      .toArray()
      .map((r) => r.person_id),
  );
  const fixed = slots.map((s) =>
    s.personId && excluded.has(s.personId) ? { ...s, locked: true } : s,
  );
  // Only a move that brings back a supported group can earn a film-led
  // comparison. Once a move is selected, include the full picture on
  // BOTH lines, even for a swap proposed by the ordinary lineup solver.
  const created = (from: string, to: string, review: UnitReview) => {
    if (review.slots.includes(from) === review.slots.includes(to)) return;
    const moved = review.slots.map((s) =>
      s === from ? to : s === to ? from : s,
    );
    if (together(moved)) return { ...review, slots: moved.sort() };
  };
  const evidence = (change: Comparison) =>
    split.flatMap(({ review, positive }) => {
      const unit = created(change.from, change.to, review);
      return unit ? [{ unit, positive }] : [];
    });
  const supported = split.filter((u) => u.positive);
  const change =
    supported.length &&
    compareSupported(fixed, projection, levels, pairs, (from, to) =>
      supported.some(({ review }) => !!created(from, to, review)),
    );
  if (change && (!standard || change.gain >= standard.gain)) {
    const formed = evidence(change);
    const review = formed.find((u) => u.positive)?.unit;
    if (review) {
      const related = formed.map((u) => u.unit).filter((u) => u !== review);
      return {
        current,
        alternative: { change, review, ...(related.length && { related }) },
      };
    }
  }
  return standard
    ? { current, standard: evidence(standard).map((u) => u.unit) }
    : { current };
}
