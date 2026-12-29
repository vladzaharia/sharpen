import { InputError } from "../../errors";
import { isSkaterSlot, slotKind } from "../lineup-slots";
import { readRoster } from "../roster";
import { lineupSettings } from "../smartmatch/method";
import { type Strengths, strengthShown } from "../strength/shown";
import { adviceReads } from "./advice";
import { admittedSamples, type ClipTimes, measuredGames } from "./control";
import { ControlWindows, controlLimit } from "./control-windows";
import { filmHints } from "./film-hints";
import { iceRead } from "./ice-prints";
import { iceReviewSql } from "./ice-sql";
import { assignedNumbers, linkedFixture } from "./identity";
import { playKey } from "./rating-types";
import {
  comparisonGames,
  type DateRow,
  directGames,
  sharedCounters,
  supportGames,
} from "./reads";
import type { TeamSkating } from "./record/scout";
import {
  type ParentReplay,
  parentReplays,
  publishedReplay,
} from "./replay-parent";
import { printColor, printKey, printNumber, validColor } from "./replay-print";
import { stillsPath } from "./resources";
import { scoutReports } from "./scout-report";
import {
  clipStillBytes,
  clipStillLimit,
  type StillAsk,
  type StillGrant,
  savedStills,
  stillAt,
  stillMoments,
  validStills,
} from "./stills";
import {
  type Angle,
  type ClipMarker,
  type EvidenceGame,
  type Finding,
  isMetric,
  isRisk,
  type JerseyPrint,
  type Matchup,
  type Metric,
  type ReviewedSequence,
  type ScoutProfile,
  type Side,
  sightingTimes,
  topics,
  validJerseyPoints,
} from "./topics";
import type { AnalysisResult, Coverage, ReviewedClip } from "./video-api";

type Sql = Pick<SqlStorage, "exec">;
type Bounds = {
  job: string;
  maxClips: number;
  seconds: number;
  side: Side | null;
  skatersOnly: boolean;
  practice?: boolean;
  icePrints?: Map<number, boolean>;
  goalieCamera?: boolean;
};
type ClipRow = {
  game: string;
  direct_game: string | null;
  job: string;
  fixture: string;
  starts_at: number;
  seconds: number | null;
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
  sync_ms?: number | null;
  metric: Metric;
  observed: number | null;
  confidence: number;
  expires: number;
  restricted: number;
  individual: number;
  unit: string | null;
  person: string | null;
  open_ice: number;
  kind: string;
  jersey: number | null;
  jersey_first: number | null;
  jersey_last: number | null;
  jersey_points: string | null;
  samples: string | null;
};
type PicturedRow = ClipRow & { moments?: Map<number, number> };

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
    ...(c.cut !== undefined &&
      inside(c.cut, -1800, seconds + 1800) && { cut: c.cut }),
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
      (c.sourceOnly === undefined || c.sourceOnly === true) &&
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

type Decision = {
  clip: ReviewedClip;
  read: ReviewedClip["reads"][number];
  subject: number | null;
  time: number;
};

// Compare on the processor's microsecond clock. Subtracting decimal
// seconds can turn an exact two-second gap into a duplicate.
export const decisionTime = (at: number) => Math.round(at * 1e6);
export const nearby = (a: number, b: number) => Math.abs(a - b) < 2_000_000;

// An anonymous angle cannot prove a second wearer. Resolve identified reads
// first so a higher-scoring anonymous copy cannot replace a private read or
// collapse two different wearers into one. Keep each winning read intact.
function rankDecision(a: Decision, b: Decision) {
  return (
    Number(a.subject === null) - Number(b.subject === null) ||
    b.clip.score - a.clip.score ||
    a.time - b.time ||
    (a.clip.id < b.clip.id ? -1 : a.clip.id > b.clip.id ? 1 : 0)
  );
}

/** One eligibility and de-duplication pass, shared by storage and the
 * Workshop. A lower-ranked duplicate cannot create a new retention window. */
function* admittedClips(
  candidates: ReviewedClip[],
  b: Pick<Bounds, "side" | "seconds" | "skatersOnly" | "goalieCamera">,
  numbers: Map<number, boolean>,
) {
  const decisions: Decision[] = [];
  const clips = new Set<string>();
  const invalidated = new Map<Metric, number[]>();
  const withdrawn: ReviewedClip[] = [];
  for (const c of candidates) {
    validClip(c, b);
    expectVideo(!clips.has(c.id));
    clips.add(c.id);
    if (c.score < 75) continue;
    // The same rule runs before de-duplication in the processor handoff
    // and in Workshop. An off-clock clip cannot inherit a neighboring
    // recording, including when an upload starts before faceoff.
    if (c.start < 0 || c.end > b.seconds || c.at >= b.seconds) continue;
    // Never erase an invalidated subject and expose the same video through
    // the opponent observation on that clip. Test all reads before de-duping.
    const rejected = c.reads.filter(
      (r) =>
        r &&
        r.side === b.side &&
        ((r.number != null && !numbers.has(r.number)) ||
          (Array.isArray(r.unit) && r.unit.some((n) => !numbers.has(n)))),
    );
    if (rejected.length) {
      withdrawn.push(c);
      for (const r of rejected) {
        if (!isMetric(r.metric) || !inside(r.at, c.start, c.end)) continue;
        const times = invalidated.get(r.metric) ?? [];
        times.push(decisionTime(r.at));
        invalidated.set(r.metric, times);
      }
      continue;
    }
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
      // Inside a single game a new puck touch can belong to a different
      // player almost immediately. Session numbers already include color.
      const subject =
        own &&
        read.number != null &&
        numbers.get(read.number) === goalie &&
        inside(read.numberConfidence ?? 0, 0.92, 1)
          ? read.number
          : null;
      // Behind-net uploads are private to their confirmed subject and staff.
      // The upload itself is never proof of identity.
      if (
        b.goalieCamera &&
        (!goalie || subject === null || c.angle !== "goalie")
      )
        continue;
      decisions.push({
        clip: c,
        read,
        subject,
        time: decisionTime(read.at),
      });
    }
  }
  // If a correction arrived during processing, its rejected clip will not
  // exist at playback. Protect every overlapping cut across angles, even
  // if the other camera measured a different decision in the lead-in.
  const blocked = new Set<ReviewedClip>();
  if (withdrawn.length) {
    for (const c of candidates)
      if (withdrawn.some((p) => p.start < c.end && c.start < p.end))
        blocked.add(c);
    for (const { clip, read, subject, time } of decisions)
      if (
        subject === null &&
        read.side === b.side &&
        invalidated.get(read.metric)?.some((t) => nearby(t, time))
      )
        blocked.add(clip);
  }

  const selected = new Map<ReviewedClip, ReviewedClip["reads"]>();
  const seen = new Map<string, Decision[]>();
  for (const decision of decisions.sort(rankDecision)) {
    const { clip, read, subject, time } = decision;
    if (blocked.has(clip)) continue;
    const key = JSON.stringify([read.side, read.metric]);
    const prior = seen.get(key) ?? [];
    if (
      prior.some(
        (p) =>
          p.clip === clip ||
          ((subject === null || subject === p.subject) && nearby(p.time, time)),
      )
    )
      continue;
    prior.push(decision);
    seen.set(key, prior);
    const accepted = selected.get(clip) ?? [];
    accepted.push(read);
    selected.set(clip, accepted);
  }
  for (const [c, accepted] of selected) yield { c, accepted };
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

// Reviewers see printed digits, never account IDs or storage keys. One
// session observation can only describe a unit wearing a single sweater.
// Fail closed on a pre-color receipt or any missing, edited or disputed kit.
function sessionClip(
  c: ReviewedClip,
  b: Bounds,
  numbers: Map<number, boolean>,
): ReviewedClip {
  validClip(c, b);
  const key = (n: number, color: unknown, goalie: boolean) => {
    if (!bounded(n, 0, 99) || !validColor(color)) return;
    const k = printKey(n, color);
    return numbers.get(k) === goalie ? k : undefined;
  };
  const reads: ReviewedClip["reads"] = [];
  for (const r of c.reads) {
    expectVideo(r && isMetric(r.metric));
    if (b.icePrints && !iceRead(c, r)) continue;
    if (r.number == null && r.unit == null) {
      reads.push(r);
      continue;
    }
    const omit = { ...c, reads: [], samples: [] };
    if (r.side !== b.side) return omit;
    const goalie = !b.skatersOnly && topics[r.metric].kind === "goalie";
    const number =
      r.number == null ? r.number : key(r.number, r.sweater, goalie);
    if (r.number != null && number == null) return omit;
    const unit: number[] = [];
    if (r.unit != null) {
      if (
        !Array.isArray(r.unit) ||
        r.unit.length > 5 ||
        (goalie && r.unit.length)
      )
        return omit;
      for (const n of r.unit) {
        const slot = key(n, r.sweater, false);
        if (slot == null) return omit;
        unit.push(slot);
      }
    }
    reads.push({ ...r, number, unit });
  }
  const samples: NonNullable<ReviewedClip["samples"]> = [];
  if (Array.isArray(c.samples) && c.samples.length <= controlLimit)
    for (const sample of c.samples) {
      const n = sample?.number;
      const slot = n == null ? undefined : key(n, sample.sweater, false);
      if (
        slot === undefined ||
        sample.control !== b.side ||
        !Array.isArray(sample.visible) ||
        sample.visible.length !== 1 ||
        sample.visible[0] !== n
      )
        return { ...c, reads, samples: [] };
      samples.push({ ...sample, number: slot, visible: [slot] });
    }
  return { ...c, reads, samples };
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
  const linked =
    b.icePrints ??
    new Map(
      sql
        .exec<{ number: number; goalie: number }>(
          `${assignedNumbers()} AND n.job=?`,
          b.job,
        )
        .toArray()
        .map((r) => [r.number, Boolean(r.goalie)]),
    );
  // A number that was only a hint is kept apart until the sheet names it.
  const numbers = new Map([
    ...filmHints(sql, b.job).map((h) => [h.number, h.goalie] as const),
    ...linked,
  ]);
  const { kind, roles } = playPlaces(sql, b.job);
  const session = b.skatersOnly || b.practice === true;
  const clips = session
    ? result.clips.map((c) => sessionClip(c, b, numbers))
    : result.clips;
  for (const { c, accepted } of admittedClips(clips, b, numbers)) {
    const id = crypto.randomUUID();
    const visible = new Set<number>();
    sql.exec(
      `INSERT INTO hone_clips(id,job,source,angle,start,end,at,score,expires,source_only,stills) VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
      id,
      b.job,
      c.id,
      c.angle,
      c.start,
      c.end,
      c.at,
      c.score,
      now + 30 * 86400,
      Number(c.sourceOnly === true),
      validStills(c.stills, clipStillBytes, c.start, c.end, clipStillLimit)
        ? JSON.stringify(c.stills)
        : null,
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
      const named = number !== null && linked.has(number);
      const whole =
        !!unit && (JSON.parse(unit) as number[]).every((n) => linked.has(n));
      const views =
        observed !== null && number !== null
          ? sightingTimes(c, read.seenAt)
          : undefined;
      if (observed !== null && !goalie) {
        if (number !== null) visible.add(number);
        if (unit) for (const n of JSON.parse(unit) as number[]) visible.add(n);
      }
      sql.exec(
        `INSERT INTO hone_reads(clip,side,metric,observed,confidence,jersey,unit,at,before_at,after_at,jersey_first,jersey_last,jersey_points,kind,playoff,role,unnamed,unnamed_unit)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        id,
        read.side,
        read.metric,
        observed,
        read.confidence,
        named ? number : null,
        whole ? unit : null,
        read.at,
        sequence?.before ?? null,
        sequence?.after ?? null,
        views?.[0] ?? null,
        views?.[1] ?? null,
        views &&
          c.angle === "rink" &&
          !c.sourceOnly &&
          (!b.practice || b.icePrints) &&
          validJerseyPoints(read.jerseyPoints)
          ? JSON.stringify(
              !session && !goalie && validColor(read.mapColor)
                ? { color: read.mapColor, points: read.jerseyPoints }
                : read.jerseyPoints,
            )
          : null,
        kind === "playoff" ? "game" : kind,
        Number(kind === "playoff"),
        roles.get(number ?? -1) ?? (goalie ? "goalie" : "unknown"),
        named ? null : number,
        whole ? null : unit,
      );
    }
    const samples = admittedSamples(c, b.side, visible, session);
    if (samples.length)
      sql.exec(
        "UPDATE hone_clips SET samples=? WHERE id=?",
        JSON.stringify(samples),
        id,
      );
  }
  return coverage;
}

/** The kind a job was ordered with, and the place each sweater was announced
 * at for that game. A usual position is never read as one. */
export function playPlaces(sql: Sql, job: string) {
  const { kind, game_id } = sql
    .exec<{ kind: string; game_id: string | null }>(
      "SELECT kind,game_id FROM hone_jobs WHERE id=?",
      job,
    )
    .one();
  const places = new Map<string, "defense" | "forward">();
  try {
    const roster = game_id ? readRoster(sql, game_id) : null;
    if (roster?.state === "published")
      for (const { personId, slot } of roster.publishedSlots ?? []) {
        const place = slotKind(slot);
        if (place === "pair") places.set(personId, "defense");
        else if (place === "line" && !isSkaterSlot(slot))
          places.set(personId, "forward");
      }
  } catch {
    // A lineup that cannot be read names no place, and the review stands.
    places.clear();
  }
  const roles = new Map(
    sql
      .exec<{ number: number; person_id: string; goalie: number }>(
        `${assignedNumbers()} AND n.job=?`,
        job,
      )
      .toArray()
      .map(({ number, person_id, goalie }) => [
        number,
        goalie ? "goalie" : (places.get(person_id) ?? "unknown"),
      ]),
  );
  // No place is kept of a person who asked to be forgotten.
  for (const { number } of sql.exec<{ number: number }>(
    `SELECT n.number+100*n.color AS number FROM hone_numbers n
     JOIN lineup_excluded x ON x.person_id=n.person_id WHERE n.job=?`,
    job,
  ))
    roles.set(number, "unknown");
  return { kind, roles };
}

const recent = `recent AS (
      SELECT j.*, CASE WHEN ${publishedReplay("?3")} THEN 1 ELSE 0 END replay,
        CASE WHEN g.ends_at<=?3 AND (g.opponent_ref IS NOT NULL OR trim(g.opponent_team_id)<>'')
          THEN g.id END direct_game,
        CASE WHEN j.level='deep' AND json_valid(j.request) THEN json_type(j.request,'$.replayParent')='text' END inherited
      FROM hone_jobs j LEFT JOIN games g ON j.game_id=g.id
      WHERE j.team_id=?1 AND j.state='complete' AND j.active=1 AND j.starts_at BETWEEN ?2 AND ?3
        AND ${linkedFixture}
      ORDER BY j.starts_at DESC,j.id DESC LIMIT 60
    )`;
const gameOf = `coalesce(j.game_id,CASE WHEN j.level='own' THEN ${iceReviewSql} END,(SELECT s.id FROM recent s WHERE s.fixture=j.fixture
      ORDER BY (s.level='deep') DESC,s.created DESC LIMIT 1))`;

function facts(
  sql: Sql,
  team: string,
  now: number,
  person: string | undefined,
  staff: boolean,
) {
  // A second angle can retain an unrelated metric after its copy of a
  // private decision was dropped. Protect the full cut across the job,
  // including when the original assignment has since been disputed.
  const rows = sql
    .exec<ClipRow>(
      `WITH ${recent}, valid AS MATERIALIZED (${assignedNumbers("recent")}), private AS MATERIALIZED (
      SELECT coalesce(j.game_id,j.id) scope,r.clip,c.start,c.end,(?=0 AND (n.person_id IS NULL OR n.person_id IS NOT ?)) restricted
      FROM recent j JOIN hone_clips c ON c.job=j.id JOIN hone_reads r ON r.clip=c.id
      LEFT JOIN valid n ON n.job=j.id AND n.number=r.jersey
      WHERE j.our_side=r.side AND r.jersey IS NOT NULL
    ) SELECT ${gameOf} game,j.direct_game,j.id job,j.fixture,j.starts_at,j.home_ref,j.away_ref,j.home_name,j.away_name,j.our_side,j.kind,
        (j.game_id IS NULL AND j.level='own') open_ice,
        c.id clip,c.start,c.end,j.ends_at-j.starts_at seconds,CASE WHEN c.source_only=0 THEN j.replay ELSE 0 END replay,
        CASE WHEN c.source_only=0 THEN j.inherited ELSE 0 END inherited,
        c.samples,c.angle,c.score,c.expires,
        CASE WHEN c.angle='goalie' AND json_valid(j.request) THEN
          CASE WHEN j.request->>'$.goalieCamera' IS NOT NULL THEN j.request->>'$.cameraSyncMs' END
        END sync_ms,
        r.side,r.metric,r.observed,r.confidence,r.at,r.before_at,r.after_at,
        r.unit,r.jersey,r.jersey_first,r.jersey_last,n.person_id person,
        CASE WHEN j.replay=1 AND c.source_only=0 AND c.start>=0 AND c.end<=j.ends_at-j.starts_at THEN
          CASE WHEN json_type(j.coverage,'$.replay.mapped')='true' THEN r.jersey_points END
        END jersey_points,
        EXISTS(SELECT 1 FROM private p WHERE p.scope=coalesce(j.game_id,j.id) AND (p.clip=c.id OR (p.start<c.end AND c.start<p.end))) individual,
        EXISTS(SELECT 1 FROM private p WHERE p.scope=coalesce(j.game_id,j.id) AND p.restricted AND (p.clip=c.id OR (p.start<c.end AND c.start<p.end))) restricted
      FROM recent j JOIN hone_clips c ON c.job=j.id JOIN hone_reads r ON r.clip=c.id
      LEFT JOIN valid n ON j.id=n.job AND n.number=r.jersey AND j.our_side=r.side
      -- Open ice is a shared recording. Only return a linked skater's own
      -- decisions, even when a second skater in the same play is unclaimed.
      -- Other recordings retain the existing whole-clip dispute rule.
      WHERE CASE WHEN j.game_id IS NULL AND j.level='own' THEN
        n.person_id IS NOT NULL AND r.unit IS NULL
      ELSE NOT EXISTS (
        SELECT 1 FROM hone_reads x WHERE x.clip=c.id AND (
          (x.jersey IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM valid q WHERE q.job=j.id AND q.number=x.jersey
          )) OR (x.unit IS NOT NULL AND EXISTS (
            SELECT 1 FROM json_each(x.unit) member
            LEFT JOIN valid q ON q.job=j.id AND q.number=member.value AND q.goalie=0
            WHERE q.person_id IS NULL
          ))
        )
      ) END
      ORDER BY j.starts_at DESC,j.id DESC,r.at DESC LIMIT 16000`,
      team,
      now - 180 * 86400,
      now,
      Number(staff),
      person ?? null,
    )
    .toArray();
  const advised = sql
    .exec<ClipRow>(
      `WITH ${recent} SELECT ${gameOf} game,j.direct_game,j.id job,j.fixture,j.starts_at,j.home_ref,j.away_ref,
        j.home_name,j.away_name,coalesce(j.our_side,'home') our_side,j.kind,j.ends_at-j.starts_at seconds,
        j.replay,j.inherited
      FROM recent j JOIN hone_advice a ON a.job=j.id WHERE j.replay=1`,
      team,
      now - 180 * 86400,
      now,
    )
    .toArray()
    .flatMap((job) =>
      adviceReads(sql, team, job.job).map(
        (read): ClipRow => ({
          ...job,
          ...read,
          side: job.our_side as ClipRow["side"],
          angle: "rink",
          score: 90,
          open_ice: 0,
          individual: 1,
          restricted: Number(!staff && read.person !== person),
          unit: null,
          before_at: null,
          after_at: null,
          jersey_first: null,
          jersey_last: null,
          jersey_points: null,
          sync_ms: null,
          samples: null,
        }),
      ),
    );
  // The newest game first, as the reads come.
  return advised.length
    ? [...rows, ...advised].sort(
        (a, b) =>
          b.starts_at - a.starts_at ||
          b.job.localeCompare(a.job) ||
          b.at - a.at,
      )
    : rows;
}

// Read beside the decisions: a clip repeats once per decision there.
function addMoments(sql: Sql, team: string, now: number, rows: PicturedRow[]) {
  const moments = new Map(
    sql
      .exec<{ id: string; start: number; end: number; stills: string }>(
        `SELECT c.id,c.start,c.end,c.stills FROM hone_clips c JOIN hone_jobs j ON j.id=c.job
        WHERE j.team_id=? AND j.active=1 AND c.stills IS NOT NULL AND c.expires>?`,
        team,
        now,
      )
      .toArray()
      .map((c) => [c.id, stillMoments(savedStills(c.stills, c.start, c.end))]),
  );
  if (moments.size) for (const r of rows) r.moments = moments.get(r.clip);
  return rows;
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
type Order = "report" | "film";
const weight = (f: Finding, order: Order) => {
  const scout = topics[f.key].kind === "scout";
  const relevant = scout || isRisk(f.key) ? f.hits : f.seen - f.hits;
  // A changed priority must not broaden existing playback grants.
  const support =
    order === "report" ? supportGames(f).length : comparisonGames(f).length;
  return (
    ((relevant + 1) / (f.seen + 4)) *
    Math.log2(2 + f.seen) *
    Math.min(3, support)
  );
};

const byWeight = (order: Order) => (a: Finding, b: Finding) =>
  weight(b, order) - weight(a, order) ||
  b.seen - a.seen ||
  a.key.localeCompare(b.key);

// Personal evidence has already passed the current assignment, attendance,
// dispute and viewer checks. No chart lookup from a naked number.
function uniform(r: ClipRow): JerseyPrint | undefined {
  if (
    !r.person ||
    r.jersey === null ||
    r.observed === null ||
    r.our_side !== r.side ||
    !inside(r.confidence, 0.8, 1) ||
    !bounded(r.jersey, 0, 1699)
  )
    return;
  const color = printColor(r.jersey);
  if (r.kind === "practice" || r.kind === "scrimmage")
    return validColor(color)
      ? { number: printNumber(r.jersey), color }
      : undefined;
  return color ? undefined : { number: r.jersey };
}

function jerseyPoints(r: ClipRow) {
  if (
    !r.jersey_points ||
    r.replay !== 1 ||
    (r.kind === "practice" && !r.open_ice) ||
    r.angle !== "rink"
  )
    return;
  try {
    const pair: unknown = JSON.parse(r.jersey_points);
    if (validJerseyPoints(pair)) return { points: pair };
    if (
      (r.kind === "game" || r.kind === "playoff") &&
      topics[r.metric].kind !== "goalie" &&
      pair &&
      typeof pair === "object" &&
      Object.keys(pair).length === 2 &&
      "color" in pair &&
      validColor(pair.color) &&
      "points" in pair &&
      validJerseyPoints(pair.points)
    )
      return { color: pair.color, points: pair.points };
  } catch {
    // A damaged pin must not prevent playback of the source frames.
  }
}

function cameraShift(r: ClipRow) {
  return r.angle === "goalie" &&
    typeof r.sync_ms === "number" &&
    Number.isSafeInteger(r.sync_ms) &&
    Math.abs(r.sync_ms) <= 500
    ? r.sync_ms / 1000
    : 0;
}

function marker(
  r: PicturedRow,
  personal: boolean,
  windows?: ControlWindows,
): ClipMarker {
  const print = personal ? uniform(r) : undefined;
  const seenAt = print && sightingTimes(r, [r.jersey_first, r.jersey_last]);
  const pin = seenAt && jerseyPoints(r);
  const confirmed =
    (r.observed === 0 || r.observed === 1) && inside(r.confidence, 0.8, 1);
  const control =
    windows &&
    confirmed &&
    r.our_side !== null &&
    jobKey(r.job) &&
    bounded(r.score, 75, 100) &&
    r.seconds !== null &&
    r.end <= r.seconds &&
    r.start <= r.at &&
    r.at < r.end &&
    windows.forMarker(
      r.clip,
      r.job,
      print && topics[r.metric].kind !== "goalie"
        ? printKey(print.number, print.color)
        : undefined,
    );
  const sequence =
    confirmed &&
    r.before_at !== null &&
    r.after_at !== null &&
    reviewedSequence(r, r.at, { before: r.before_at, after: r.after_at });
  const net =
    personal &&
    !!r.person &&
    r.angle === "goalie" &&
    topics[r.metric].kind === "goalie";
  const shift = net ? cameraShift(r) : 0;
  const still = r.moments?.get(r.at);
  const before = sequence ? r.moments?.get(sequence.before) : undefined;
  const after = sequence ? r.moments?.get(sequence.after) : undefined;
  if (seenAt && shift) {
    seenAt[0] += shift;
    seenAt[1] += shift;
  }
  return {
    id: r.clip,
    rate: playKey(r.clip, r.side === r.our_side ? "us" : "them", r.metric),
    ...(net && { net: { start: r.start + shift, end: r.end + shift } }),
    ...(seenAt && { sourceStart: r.start + shift }),
    // Apply an observed competitive color only to this moment. Control and
    // eligibility above use the original number or dated session assignment.
    ...(print && {
      print: { ...print, ...(seenAt && { seenAt }), ...pin },
    }),
    ...(r.replay > 0 &&
      r.angle === "rink" &&
      (r.kind !== "practice" || r.open_ice) && {
        replay: { start: r.start, end: r.end },
        ...(r.our_side !== null && { reel: `game-${r.job}` }),
        ...(control && { control }),
      }),
    at: r.at + shift,
    ...(sequence && {
      sequence: shift
        ? { before: sequence.before + shift, after: sequence.after + shift }
        : sequence,
    }),
    angle: r.angle,
    matched: !!r.observed,
    score: r.score,
    ...(still !== undefined && {
      stills: {
        at: still,
        ...(before !== undefined && { before }),
        ...(after !== undefined && { after }),
      },
    }),
  };
}

// A separately submitted net camera uses the same game clock. Resolve
// matching reads after checking current viewer grants, so a duplicate can
// never restore disputed or private footage. Keep one decision per wearer.
function uniqueAngles(items: ClipRow[]) {
  if (items.every((r) => r.job === items[0]?.job)) return items;
  const ranked = [...items].sort(
    (a, b) =>
      Number(a.person === null) - Number(b.person === null) ||
      Number(a.observed === null) - Number(b.observed === null) ||
      b.score - a.score ||
      b.confidence - a.confidence ||
      a.at - b.at ||
      a.clip.localeCompare(b.clip),
  );
  const keep = new Set<ClipRow>();
  for (const r of ranked) {
    if (
      ![...keep].some(
        (other) =>
          (r.person === null || r.person === other.person) &&
          nearby(
            decisionTime(r.at + cameraShift(r)),
            decisionTime(other.at + cameraShift(other)),
          ),
      )
    )
      keep.add(r);
  }
  return items.filter((r) => keep.has(r));
}

function summarizeRows(
  rows: ClipRow[],
  now: number,
  windows?: ControlWindows,
  personal = false,
  limit = 10,
): Finding[] {
  const results: Finding[] = [];
  for (const [key, reads] of group(rows, (r) => r.metric)) {
    const games: EvidenceGame[] = [];
    let seen = 0,
      hits = 0,
      unclear = 0;
    for (const [id, candidates] of group(reads, (r) => r.game)) {
      const items =
        topics[key].kind === "goalie" ? uniqueAngles(candidates) : candidates;
      const first = items[0];
      if (!first || games.length >= limit) continue;
      const known = items.filter((r) => r.observed !== null);
      const count = known.filter((r) => r.observed === 1).length;
      // A decision still counts once when the rink read ranks higher.
      // Keep the player's own net angle available at that clock.
      const visible =
        personal && items !== candidates
          ? candidates.filter(
              (r) =>
                r.observed !== null &&
                (r.angle === "goalie" || items.includes(r)),
            )
          : known;
      const unknown = items.length - known.length;
      const session =
        first.kind === "scrimmage" || first.kind === "practice"
          ? first.kind
          : undefined;
      const print =
        personal &&
        known[0] &&
        known.every(
          (r) => r.jersey === known[0]?.jersey && r.person === known[0]?.person,
        )
          ? uniform(known[0])
          : undefined;
      games.push({
        id,
        ...(print && { print }),
        ...(session && { session }),
        title: otherName(first),
        at: first.starts_at,
        hits: count,
        seen: known.length,
        unclear: unknown,
        clips: visible
          .filter((r) => r.expires > now)
          .sort((a, b) => b.score - a.score || a.at - b.at)
          .map((r) => marker(r, personal, windows)),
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
  return results.sort(byWeight("report"));
}

export type Evidence = {
  times?: ClipTimes[];
  personal: Finding[];
  team: Finding[];
  /** Competitive reads safe to use for team recommendations and game cues. */
  group?: Finding[];
  scouts: ScoutProfile[];
  /** How an opponent's whole team skates, for Captains and Alternates. */
  skating?: TeamSkating[];
  /** What the division's scores say of the opponents and of us, for Captains and Alternates. */
  strength?: Strengths;
  matchups: Matchup[];
  players: { id: string; findings: Finding[] }[];
  /** Topics this viewer's ratings put last. */
  last?: Metric[];
};
// A saved focus can outlive a ten-game picker or the three suggestions
// for an opponent. Keep this resolver local to the request. It reuses the
// already vetted 180-day facts and cannot add any media permission.
export type Recall = (
  source: "personal" | "team" | "opponent",
  key: Metric,
  opponent?: string,
) => Finding | undefined;

// Only supplement dates from the staff report. The display ID alone can
// also identify a standalone scouting job. linkedFixture verifies both
// clubs and the assignment, and direct_game excludes name-only opponents.
function addOpponentMeetings(
  matchups: Matchup[],
  scouts: ScoutProfile[],
  rows: ClipRow[],
) {
  const byGame = group(rows, (r) => r.game);
  for (const scout of scouts) {
    const match = matchups.find((m) => m.id === scout.id);
    const dates = new Set(match ? directGames(match).map((g) => g.id) : []);
    const meetings: DateRow[] = [];
    for (const { key, games } of scout.findings)
      for (const { id, at, seen } of games) {
        if (!seen || dates.has(id)) continue;
        const plays = byGame.get(id);
        const first = plays?.[0];
        if (
          !plays ||
          !first ||
          plays.some(
            (r) =>
              r.direct_game !== id ||
              !r.our_side ||
              r.our_side !== first.our_side ||
              r.side === r.our_side ||
              subject(r) !== scout.id ||
              r.starts_at !== at,
          ) ||
          !plays.some(
            (r) =>
              r.metric === key &&
              (r.observed === 0 || r.observed === 1) &&
              inside(r.confidence, 0.8, 1),
          )
        )
          continue;
        dates.add(id);
        meetings.push({ id, title: subjectName(first), at });
      }
    meetings.sort((a, b) => b.at - a.at);
    const latest = meetings[0];
    if (!latest) continue;
    if (match) match.meetings = meetings;
    else
      matchups.push({
        id: scout.id,
        name: latest.title,
        findings: [],
        units: [],
        meetings,
      });
  }
}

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
    return {
      report: empty,
      parents: new Map<string, ParentReplay>(),
      recall: undefined,
    };
  const rows = addMoments(sql, team, now, facts(sql, team, now, person, staff));
  const windows = requested === undefined ? new ControlWindows() : undefined;
  const times = measuredGames(sql, team, rows, person, staff, windows);
  const summarize = (items: ClipRow[], personal = false) =>
    summarizeRows(items, now, windows, personal);
  const own = rows.filter((r) => r.side === r.our_side);
  const personal = person
    ? summarize(
        own.filter((r) => r.person === person),
        true,
      )
    : [];
  // Unattributed goalie decisions on the ordinary rink camera can teach
  // the whole team. Keep every personal goalie read and every net camera
  // cut in the authorized player and C/A review only.
  const teamRows = own.filter(
    (r) =>
      topics[r.metric].kind !== "goalie" ||
      (r.angle === "rink" && !r.individual),
  );
  // A player's private practice and corrections must never reopen through
  // the team or scouting tabs. Keep team counts for competitive decisions,
  // but a clip attributed to a teammate requires a coaching seat.
  const shareable = (r: ClipRow) => (r.restricted ? { ...r, expires: 0 } : r);
  // Use the same safe source for every member and every coach. Remove
  // observations spanning an individual decision on any camera, including
  // the viewer’s own, before ranking a suggestion or publishing a cue.
  const groupRows = teamRows.filter((r) => competitor(r) && !r.individual);
  const teamReport = summarize(
    staff ? teamRows : teamRows.filter(competitor).map(shareable),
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
    const limit = staff ? 10 : 3;
    const ranked = summarize(plays.map(shareable));
    // Reserve the last spot in the opponent preview for a supported
    // goalie tendency. Keep the original order for playback grants below.
    const keeper = ranked.find(
      (f) => (f.key === "scout16" || f.key === "scout17") && f.hits > 0,
    );
    const preview = [...ranked];
    if (keeper && ranked.indexOf(keeper) > 2) {
      preview.splice(ranked.indexOf(keeper), 1);
      preview.splice(2, 0, keeper);
    }
    const findings = preview.slice(0, limit);
    if (findings.length) {
      // The scouting report can contain additional footage in its owner's
      // own view. A lesson must be identical for everyone on the team.
      // Filter within already authorized topics, dates and clip grants.
      let safe: Finding[] | undefined;
      if (plays.some((r) => r.individual)) {
        const visible = new Map(
          findings.map((f) => [f.key, new Set(f.games.map((g) => g.id))]),
        );
        const common = summarize(
          plays.filter(
            (r) => !r.individual && visible.get(r.metric)?.has(r.game),
          ),
        );
        safe = findings.flatMap(
          (f) => common.find((o) => o.key === f.key) ?? [],
        );
      }
      // Playback was scoped to the original three or ten topics using
      // all comparable dates. A change in support can promote counts, but
      // cannot grant new markers in either the report or its shared subset.
      if (ranked.length > limit) {
        const film = new Set(
          ranked
            .sort(byWeight("film"))
            .slice(0, limit)
            .map((f) => f.key),
        );
        for (const f of [...findings, ...(safe ?? [])])
          if (!film.has(f.key)) for (const game of f.games) game.clips = [];
      }
      scouts.push({
        id,
        name: subjectName(first),
        played: new Set(plays.map((r) => r.fixture)).size,
        last: first.starts_at,
        findings,
        ...(safe && { group: safe }),
      });
    }
  }
  const parents = parentReplays(sql, team, now, scouts, scoutRows, requested);
  const report: Evidence = {
    ...empty,
    personal,
    team: teamReport,
    ...((teamRows.length !== groupRows.length ||
      teamReport.some((f) => topics[f.key].kind === "goalie")) && {
      group: summarize(groupRows),
    }),
    scouts,
    ...(times.length && { times }),
  };
  const recall: Recall = (source, key, club) => {
    if (source === "personal" && (staff || !person)) return;
    if (source === "opponent" && !club) return;
    const records =
      source === "team"
        ? groupRows
        : source === "personal"
          ? own.filter((r) => r.person === person)
          : rows.filter(
              (r) =>
                competitor(r) &&
                r.side !== r.our_side &&
                topics[r.metric].kind === "scout" &&
                subject(r) === club &&
                !r.individual,
            );
    const finding = summarizeRows(
      records
        .filter((r) => r.metric === key)
        .map((r) => ({ ...r, expires: 0 })),
      now,
      undefined,
      false,
      60,
    )[0];
    if (!finding) return;
    const visible =
      source === "team"
        ? (report.group ?? report.team)
        : source === "personal"
          ? report.personal
          : sharedCounters(report.scouts.find((s) => s.id === club));
    const dates = visible?.find((f) => f.key === key)?.games;
    // The only allowed clip markers are those already delivered to this
    // viewer on this exact decision. Never bring back an expired clip.
    for (const g of finding.games)
      g.clips = dates?.find((d) => d.id === g.id)?.clips ?? [];
    return finding;
  };
  if (!staff) return { report, parents, recall };
  const players = [
    ...group(
      own.filter((r) => r.person),
      (r) => r.person,
    ),
  ].flatMap(([id, records]) =>
    id ? [{ id, findings: summarize(records, true) }] : [],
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
      const findings = summarize(records);
      return findings.length
        ? [{ players: JSON.parse(key) as string[], findings }]
        : [];
    });
    matchups.push({
      id,
      name: otherName(first),
      findings: summarize(plays),
      units: units.slice(0, 16),
    });
  }
  addOpponentMeetings(matchups, scouts, scoutRows);
  const skating = scoutReports(sql, team);
  // Built for a page or a message, not to check one clip.
  const strength =
    requested === undefined
      ? strengthShown(sql, team, [
          opponent,
          ...scouts.map((s) => s.id),
          ...skating.map((s) => s.id),
        ])
      : undefined;
  return {
    report: {
      ...report,
      ...(skating.length && { skating }),
      ...(strength && { strength }),
      players,
      matchups,
    },
    parents,
    recall,
  };
}

export function reviewEvidence(
  sql: Sql,
  team: string,
  now: number,
  person: string | undefined,
  staff: boolean,
  opponent?: string,
) {
  const { report, recall } = project(sql, team, now, person, staff, opponent);
  return { report, recall };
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

/** Every game with a marker this viewer is given. */
export const deliveredGames = (report: Evidence): EvidenceGame[] =>
  [
    ...report.personal,
    ...report.team,
    ...(report.group ?? []),
    ...report.scouts.flatMap((s) => s.findings),
    ...report.players.flatMap((p) => p.findings),
    ...report.matchups.flatMap((m) => [
      ...m.findings,
      ...m.units.flatMap((u) => u.findings),
    ]),
  ].flatMap((f) => f.games);

// Every marker this viewer is given. Nothing outside it plays or is shown.
const delivered = (report: Evidence): ClipMarker[] =>
  deliveredGames(report).flatMap((g) => g.clips);

/** The pictures of moments whose own marker is delivered to this viewer. */
export function clipStills(
  sql: Sql,
  viewer: {
    guildId: string;
    teamId: string;
    personId?: string;
    staff: boolean;
  },
  now: number,
  opponent: string | undefined,
  asks: StillAsk[],
): StillGrant[] {
  if (!asks.length) return [];
  const { guildId, teamId, personId, staff } = viewer;
  const { report } = project(sql, teamId, now, personId, staff, opponent, null);
  const shown = new Map<string, Set<number>>();
  for (const { id, stills } of delivered(report)) {
    if (!stills) continue;
    const places = shown.get(id) ?? new Set();
    for (const n of [stills.at, stills.before, stills.after])
      if (n !== undefined) places.add(n);
    shown.set(id, places);
  }
  return asks.flatMap(({ id, source, n, size }) => {
    if (!shown.get(source)?.has(n)) return [];
    const row = sql
      .exec<{
        job: string;
        source: string;
        start: number;
        end: number;
        stills: string | null;
      }>(
        "SELECT job,source,start,end,stills FROM hone_clips WHERE id=? AND expires>?",
        source,
        now,
      )
      .toArray()[0];
    if (!row) return [];
    const pack = savedStills(row.stills, row.start, row.end);
    const at = [...stillMoments(pack).keys()][n];
    const found = stillAt(pack, at, size);
    return found
      ? [
          {
            id,
            key: stillsPath(guildId, teamId, row.job, row.source),
            ...found,
          },
        ]
      : [];
  });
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
  if (
    !delivered(report).some(
      (c) => c.id === id && (!replay || c.replay !== undefined),
    )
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
