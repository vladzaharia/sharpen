import { InputError } from "../../errors";
import { lineupSettings } from "../smartmatch/method";
import { admittedSamples, type ClipTimes, measuredGames } from "./control";
import { assignedNumbers, linkedFixture } from "./identity";
import { comparisonGames } from "./reads";
import {
  directReplay,
  type ParentReplay,
  parentReplays,
} from "./replay-parent";
import {
  type Angle,
  type ClipMarker,
  type EvidenceGame,
  type Finding,
  isMetric,
  isRisk,
  type Matchup,
  type Metric,
  type ReviewedSequence,
  type ScoutProfile,
  type Side,
  topics,
} from "./topics";
import type { AnalysisResult, Coverage, ReviewedClip } from "./video-api";

type Sql = Pick<SqlStorage, "exec">;
type Bounds = {
  job: string;
  maxClips: number;
  seconds: number;
  side: Side | null;
  skatersOnly: boolean;
};
type ClipRow = {
  game: string;
  job: string;
  fixture: string;
  starts_at: number;
  home_ref: string;
  away_ref: string;
  home_name: string;
  away_name: string;
  side: Side;
  our_side: Side | null;
  clip: string;
  replay: number;
  inherited: number;
  start: number;
  end: number;
  at: number;
  before_at: number | null;
  after_at: number | null;
  score: number;
  angle: Angle;
  metric: Metric;
  observed: number | null;
  confidence: number;
  expires: number;
  unit: string | null;
  person: string | null;
  kind: string;
  jersey: number | null;
  samples: string | null;
};

export function expectVideo(
  ok: unknown,
  message = "Check the recording details.",
): asserts ok {
  if (!ok) throw new InputError(message);
}
const inside = (value: number, min: number, max: number) =>
  Number.isFinite(value) && value >= min && value <= max;
const bounded = (value: number, min: number, max: number) =>
  Number.isSafeInteger(value) && inside(value, min, max);
export const jobKey = (key: unknown): key is string =>
  typeof key === "string" && /^[a-zA-Z0-9_-]{1,80}$/.test(key);

function limitCoverage(c: Coverage, seconds: number): Coverage {
  expectVideo(
    c?.complete === false &&
      (c.mode === "clips" || c.mode === "full") &&
      inside(c.seconds, 0, 14400) &&
      bounded(c.sampledFrames, 0, 500000) &&
      Array.isArray(c.intervals) &&
      c.intervals.length <= 32,
  );
  return {
    complete: false,
    mode: c.mode,
    seconds: c.seconds,
    sampledFrames: c.sampledFrames,
    intervals: c.intervals.map((span) => {
      expectVideo(
        span &&
          inside(span.start, -1800, seconds + 1800) &&
          inside(span.end, span.start, seconds + 1800),
      );
      return { start: span.start, end: span.end };
    }),
  };
}

function validClip(
  c: ReviewedClip,
  b: Pick<Bounds, "seconds" | "skatersOnly">,
) {
  expectVideo(
    c &&
      jobKey(c.id) &&
      ["rink", "goalie"].includes(c.angle) &&
      !(b.skatersOnly && c.angle === "goalie") &&
      inside(c.start, -1800, b.seconds + 1800) &&
      inside(c.end, c.start + 0.1, c.start + 60) &&
      inside(c.at, c.start, c.end) &&
      bounded(c.score, 0, 100) &&
      Array.isArray(c.reads) &&
      c.reads.length <= 32,
  );
}

// Only the processor sees the two providers' submitted frame indices. Keep
// their agreed timestamps together or omit the pair without losing the read.
function reviewedSequence(
  clip: Pick<ReviewedClip, "start" | "end">,
  at: number,
  sequence?: ReviewedSequence,
): ReviewedSequence | undefined {
  if (
    !sequence ||
    typeof sequence !== "object" ||
    Array.isArray(sequence) ||
    Object.keys(sequence).length !== 2 ||
    !Object.hasOwn(sequence, "before") ||
    !Object.hasOwn(sequence, "after")
  )
    return;
  const { start, end } = clip;
  const { before, after } = sequence;
  if (
    [start, before, at, after, end].every(Number.isFinite) &&
    0 <= start &&
    start <= before &&
    before < at &&
    at < after &&
    after < end
  )
    return { before, after };
}

/** One eligibility and de-duplication pass, shared by storage and the
 * Workshop. A lower-ranked duplicate cannot create a new retention window. */
function* admittedClips(
  candidates: ReviewedClip[],
  b: Pick<Bounds, "side" | "seconds" | "skatersOnly">,
  numbers: Map<number, boolean>,
) {
  const decisions = new Map<string, number[]>();
  const clips = new Set<string>();
  for (const c of candidates) validClip(c, b);
  for (const c of [...candidates].sort((x, y) => y.score - x.score)) {
    expectVideo(!clips.has(c.id));
    clips.add(c.id);
    if (c.score < 75) continue;
    // The same rule runs before de-duplication in the processor handoff
    // and in Workshop. An off-clock clip cannot inherit a neighboring
    // recording, including when an upload starts before faceoff.
    if (c.start < 0 || c.end > b.seconds || c.at >= b.seconds) continue;
    // Never erase an invalidated subject and expose the same video through
    // the opponent observation on that clip. Test all reads before de-duping.
    if (
      c.reads.some(
        (r) =>
          r &&
          r.side === b.side &&
          ((r.number != null && !numbers.has(r.number)) ||
            (Array.isArray(r.unit) && r.unit.some((n) => !numbers.has(n)))),
      )
    )
      continue;
    const metrics = new Set<string>();
    const accepted: ReviewedClip["reads"] = [];
    for (const read of c.reads) {
      expectVideo(
        read &&
          isMetric(read.metric) &&
          ["home", "away"].includes(read.side) &&
          inside(read.at, c.start, c.end) &&
          (read.observed === null || typeof read.observed === "boolean") &&
          inside(read.confidence, 0, 1) &&
          inside(read.sideConfidence, 0, 1),
      );
      const definition = topics[read.metric];
      const own = b.side === read.side;
      const goalie = definition.kind === "goalie";
      const scout = definition.kind === "scout";
      // Exits are also used to estimate the pressure applied by the opposing side.
      const pressure = read.metric === "press1" || read.metric === "press2";
      if (
        (own && scout) ||
        (!own && !scout && !pressure) ||
        read.sideConfidence < 0.9 ||
        (goalie && b.skatersOnly) ||
        (c.angle === "goalie" && !goalie)
      )
        continue;
      const key = JSON.stringify([read.side, read.metric]);
      if (metrics.has(key)) continue;
      const seen = decisions.get(key) ?? [];
      if (seen.some((at) => Math.abs(at - read.at) < 2)) continue;
      seen.push(read.at);
      decisions.set(key, seen);
      metrics.add(key);
      accepted.push(read);
    }
    if (accepted.length) yield { c, accepted };
  }
}
export function scoutVideos(candidates: ReviewedClip[], seconds: number) {
  const playable = new Set<string>();
  for (const { c, accepted } of admittedClips(
    candidates,
    { side: null, seconds, skatersOnly: false },
    new Map(),
  )) {
    if (
      c.angle === "rink" &&
      c.at >= 0 &&
      c.at < seconds &&
      accepted.some((r) => r.observed !== null && r.confidence >= 0.8)
    )
      playable.add(c.id);
  }
  return candidates.filter((c) => playable.has(c.id));
}

// The registry owns the explanations. Only discrete, independently reviewed
// observations cross the processing boundary. Keep uncertain opportunities
// out of both numerator and denominator and never project a full-game total.
export function saveEvidence(
  sql: Sql,
  b: Bounds,
  result: AnalysisResult,
  now: number,
) {
  expectVideo(
    result &&
      Array.isArray(result.clips) &&
      bounded(result.reviewed, 0, b.maxClips) &&
      result.clips.length <= result.reviewed,
  );
  const coverage = limitCoverage(result.coverage, b.seconds);
  const numbers = new Map(
    sql
      .exec<{ number: number; goalie: number }>(
        `${assignedNumbers()} AND n.job=?`,
        b.job,
      )
      .toArray()
      .map((r) => [r.number, Boolean(r.goalie)]),
  );
  for (const { c, accepted } of admittedClips(result.clips, b, numbers)) {
    const id = crypto.randomUUID();
    const visible = new Set<number>();
    sql.exec(
      `INSERT INTO hone_clips(id,job,source,angle,start,end,at,score,expires) VALUES(?,?,?,?,?,?,?,?,?)`,
      id,
      b.job,
      c.id,
      c.angle,
      c.start,
      c.end,
      c.at,
      c.score,
      now + 30 * 86400,
    );
    for (const read of accepted) {
      const own = b.side === read.side;
      const goalie = topics[read.metric].kind === "goalie";
      const number =
        own &&
        read.number != null &&
        numbers.get(read.number) === goalie &&
        inside(read.numberConfidence ?? 0, 0.92, 1)
          ? read.number
          : null;
      const unit =
        own &&
        !goalie &&
        Array.isArray(read.unit) &&
        read.unit.length >= 2 &&
        read.unit.length <= 5 &&
        new Set(read.unit).size === read.unit.length &&
        read.unit.every((n) => numbers.get(n) === false)
          ? JSON.stringify([...read.unit].sort((a, b) => a - b))
          : null;
      const observed =
        read.confidence >= 0.8 && read.observed !== null
          ? Number(read.observed)
          : null;
      const sequence =
        observed === null
          ? undefined
          : reviewedSequence(c, read.at, read.sequence);
      if (observed !== null && !goalie) {
        if (number !== null) visible.add(number);
        if (unit) for (const n of JSON.parse(unit) as number[]) visible.add(n);
      }
      sql.exec(
        `INSERT INTO hone_reads(clip,side,metric,observed,confidence,jersey,unit,at,before_at,after_at)
         VALUES(?,?,?,?,?,?,?,?,?,?)`,
        id,
        read.side,
        read.metric,
        observed,
        read.confidence,
        number,
        unit,
        read.at,
        sequence?.before ?? null,
        sequence?.after ?? null,
      );
    }
    const samples = admittedSamples(c, b.side, visible);
    if (samples.length)
      sql.exec(
        "UPDATE hone_clips SET samples=? WHERE id=?",
        JSON.stringify(samples),
        id,
      );
  }
  return coverage;
}

function facts(sql: Sql, team: string, now: number) {
  return sql
    .exec<ClipRow>(
      `WITH recent AS (
      SELECT j.*, ${directReplay} replay,
        CASE WHEN j.level='deep' AND json_valid(j.request) THEN json_type(j.request,'$.replayParent')='text' END inherited
      FROM hone_jobs j LEFT JOIN games g ON j.game_id=g.id
      WHERE j.team_id=? AND j.state='complete' AND j.active=1 AND j.starts_at BETWEEN ? AND ?
        AND ${linkedFixture}
      ORDER BY j.starts_at DESC,j.id DESC LIMIT 60
    ), valid AS MATERIALIZED (${assignedNumbers("recent")}) SELECT coalesce(j.game_id,(SELECT s.id FROM recent s WHERE s.fixture=j.fixture
      ORDER BY (s.level='deep') DESC,s.created DESC LIMIT 1)) game,j.id job,j.fixture,j.starts_at,j.home_ref,j.away_ref,j.home_name,j.away_name,j.our_side,j.kind,
        c.id clip,c.start,c.end,j.replay,j.inherited,
        c.samples,c.angle,c.score,c.expires,r.side,r.metric,r.observed,r.confidence,r.at,r.before_at,r.after_at,
        r.unit,r.jersey,n.person_id person
      FROM recent j JOIN hone_clips c ON c.job=j.id JOIN hone_reads r ON r.clip=c.id
      LEFT JOIN valid n ON j.id=n.job AND n.number=r.jersey AND j.our_side=r.side
      WHERE NOT EXISTS (
        SELECT 1 FROM hone_reads x WHERE x.clip=c.id AND (
          (x.jersey IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM valid q WHERE q.job=j.id AND q.number=x.jersey
          )) OR (x.unit IS NOT NULL AND EXISTS (
            SELECT 1 FROM json_each(x.unit) member
            LEFT JOIN valid q ON q.job=j.id AND q.number=member.value AND q.goalie=0
            WHERE q.person_id IS NULL
          ))
        )
      )
      ORDER BY j.starts_at DESC,j.id DESC,r.at DESC LIMIT 16000`,
      team,
      now - 180 * 86400,
      now,
    )
    .toArray();
}

const subject = (r: ClipRow) => (r.side === "home" ? r.home_ref : r.away_ref);
const subjectName = (r: ClipRow) =>
  r.side === "home" ? r.home_name : r.away_name;
const other = (r: ClipRow) => (r.side === "home" ? r.away_ref : r.home_ref);
const otherName = (r: ClipRow) =>
  r.side === "home" ? r.away_name : r.home_name;
const competitor = (r: ClipRow) => r.kind === "game" || r.kind === "playoff";

function group<K>(rows: ClipRow[], key: (r: ClipRow) => K) {
  const map = new Map<K, ClipRow[]>();
  for (const r of rows) {
    const k = key(r);
    const list = map.get(k) ?? [];
    list.push(r);
    map.set(k, list);
  }
  return map;
}
const weight = (f: Finding) => {
  const scout = topics[f.key].kind === "scout";
  const relevant = scout || isRisk(f.key) ? f.hits : f.seen - f.hits;
  // Avoid promoting a one-off over a pattern in multiple games.
  return (
    ((relevant + 1) / (f.seen + 4)) *
    Math.log2(2 + f.seen) *
    Math.min(3, comparisonGames(f).length)
  );
};

function marker(r: ClipRow): ClipMarker {
  const sequence =
    (r.observed === 0 || r.observed === 1) &&
    inside(r.confidence, 0.8, 1) &&
    r.before_at !== null &&
    r.after_at !== null &&
    reviewedSequence(r, r.at, { before: r.before_at, after: r.after_at });
  return {
    id: r.clip,
    ...(r.replay > 0 &&
      r.angle === "rink" &&
      r.kind !== "practice" && {
        replay: { start: r.start, end: r.end },
        ...(r.our_side !== null && { reel: `game-${r.job}` }),
      }),
    at: r.at,
    ...(sequence && { sequence }),
    angle: r.angle,
    matched: !!r.observed,
    score: r.score,
  };
}

function summarize(rows: ClipRow[], now: number): Finding[] {
  const results: Finding[] = [];
  for (const [key, reads] of group(rows, (r) => r.metric)) {
    const games: EvidenceGame[] = [];
    let seen = 0,
      hits = 0,
      unclear = 0;
    for (const [id, items] of group(reads, (r) => r.game)) {
      const first = items[0];
      if (!first || games.length === 10) continue;
      const known = items.filter((r) => r.observed !== null);
      const count = known.filter((r) => r.observed === 1).length;
      const unknown = items.length - known.length;
      const session =
        first.kind === "scrimmage" || first.kind === "practice"
          ? first.kind
          : undefined;
      games.push({
        id,
        ...(session && { session }),
        title: otherName(first),
        at: first.starts_at,
        hits: count,
        seen: known.length,
        unclear: unknown,
        clips: known
          .filter((r) => r.expires > now)
          .sort((a, b) => b.score - a.score || a.at - b.at)
          .map(marker),
      });
    }
    // Game, scrimmage and practice opportunities are not interchangeable.
    // Preserve the complete date picker but count one context at a time.
    const scope =
      games.find((g) => !g.session && g.seen) ?? games.find((g) => g.seen);
    const comparable = games.filter((g) => g.session === scope?.session);
    for (const g of comparable) {
      seen += g.seen;
      hits += g.hits;
      unclear += g.unclear;
    }
    if (seen && (hits > 0 || topics[key].kind !== "scout"))
      results.push({ key, hits, seen, unclear, games });
  }
  return results.sort(
    (a, b) =>
      weight(b) - weight(a) || b.seen - a.seen || a.key.localeCompare(b.key),
  );
}

export type Evidence = {
  times?: ClipTimes[];
  personal: Finding[];
  team: Finding[];
  scouts: ScoutProfile[];
  matchups: Matchup[];
  players: { id: string; findings: Finding[] }[];
};
function project(
  sql: Sql,
  team: string,
  now: number,
  person: string | undefined,
  staff: boolean,
  opponent?: string,
  requested?: string | null,
) {
  const empty: Evidence = {
    personal: [],
    team: [],
    scouts: [],
    matchups: [],
    players: [],
  };
  if (!lineupSettings(sql, team).honePlusEnabled)
    return { report: empty, parents: new Map<string, ParentReplay>() };
  const rows = facts(sql, team, now);
  const times = measuredGames(sql, team, rows, person, staff);
  const own = rows.filter((r) => r.side === r.our_side);
  const personal = person
    ? summarize(
        own.filter((r) => r.person === person),
        now,
      )
    : [];
  const teamRows = own.filter((r) => topics[r.metric].kind !== "goalie");
  // A player's private practice and corrections must never reopen through
  // the team or scouting tabs. Keep team counts for competitive decisions,
  // but a clip attributed to a teammate requires a coaching seat.
  const restricted = new Set(
    staff
      ? []
      : rows.filter((r) => r.person && r.person !== person).map((r) => r.clip),
  );
  const shareable = (r: ClipRow) =>
    restricted.has(r.clip) ? { ...r, expires: 0 } : r;
  const teamReport = summarize(
    staff ? teamRows : teamRows.filter(competitor).map(shareable),
    now,
  );
  const scoutRows = rows.filter(
    (r) =>
      competitor(r) &&
      r.side !== r.our_side &&
      topics[r.metric].kind === "scout" &&
      (staff || subject(r) === opponent),
  );
  const scouts: ScoutProfile[] = [];
  for (const [id, plays] of group(scoutRows, subject)) {
    const first = plays[0];
    if (!id || !first) continue;
    const findings = summarize(plays.map(shareable), now).slice(
      0,
      staff ? 10 : 3,
    );
    if (findings.length)
      scouts.push({
        id,
        name: subjectName(first),
        played: new Set(plays.map((r) => r.fixture)).size,
        last: first.starts_at,
        findings,
      });
  }
  const parents = parentReplays(sql, team, now, scouts, scoutRows, requested);
  const report: Evidence = {
    ...empty,
    personal,
    team: teamReport,
    scouts,
    ...(times.length && { times }),
  };
  if (!staff) return { report, parents };
  const players = [
    ...group(
      own.filter((r) => r.person),
      (r) => r.person,
    ),
  ].flatMap(([id, records]) =>
    id ? [{ id, findings: summarize(records, now) }] : [],
  );
  const matchups: Matchup[] = [];
  const jersey = new Map(
    sql
      .exec<{ job: string; number: number; person_id: string }>(
        `${assignedNumbers()} AND j.team_id=? AND j.active=1 AND n.goalie=0 AND j.starts_at>=?`,
        team,
        now - 180 * 86400,
      )
      .toArray()
      .map((n) => [JSON.stringify([n.job, n.number]), n.person_id]),
  );
  for (const [id, plays] of group(teamRows.filter(competitor), other)) {
    const first = plays[0];
    if (!first || !id) continue;
    const combos = group(
      plays.filter((r) => r.unit),
      (r) => {
        const people = (JSON.parse(r.unit ?? "[]") as number[]).map((n) =>
          jersey.get(JSON.stringify([r.job, n])),
        );
        return people.includes(undefined) ? "" : JSON.stringify(people.sort());
      },
    );
    const units = [...combos].flatMap(([key, records]) => {
      if (!key || records.length < 2) return [];
      const findings = summarize(records, now);
      return findings.length
        ? [{ players: JSON.parse(key) as string[], findings }]
        : [];
    });
    matchups.push({
      id,
      name: otherName(first),
      findings: summarize(plays, now),
      units: units.slice(0, 16),
    });
  }
  return { report: { ...report, players, matchups }, parents };
}

export function evidence(
  sql: Sql,
  team: string,
  now: number,
  person: string | undefined,
  staff: boolean,
  opponent?: string,
): Evidence {
  return project(sql, team, now, person, staff, opponent).report;
}

export function clipLocation(
  sql: Sql,
  team: string,
  now: number,
  person: string | undefined,
  staff: boolean,
  opponent: string | undefined,
  id: string,
  replay = false,
) {
  const { report, parents } = project(
    sql,
    team,
    now,
    person,
    staff,
    opponent,
    replay ? id : null,
  );
  const eligible = [
    ...report.personal,
    ...report.team,
    ...report.scouts.flatMap((s) => s.findings),
    ...report.players.flatMap((p) => p.findings),
    ...report.matchups.flatMap((m) => [
      ...m.findings,
      ...m.units.flatMap((u) => u.findings),
    ]),
  ];
  if (
    !eligible.some((f) => f.games.some((g) => g.clips.some((c) => c.id === id)))
  )
    return null;
  const row = sql
    .exec<{ job: string; source: string }>(
      "SELECT job,source FROM hone_clips WHERE id=? AND expires>?",
      id,
      now,
    )
    .toArray()[0];
  const parent = parents.get(id);
  return row ? { ...row, ...(parent && { parent }) } : null;
}
