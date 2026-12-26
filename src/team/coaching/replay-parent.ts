import { jerseyColors } from "../../core/jerseys";
import { isMutationId } from "../../core/ledger";
import { sha256Hex } from "../../sha256";
import type { BudgetQuote } from "./budget";
import {
  contextSeconds,
  type ReplaySpan,
  replayPartLimit,
  scoutCacheLimit,
} from "./replay-format";
import type { ScoutProfile } from "./topics";
import type { RunRequest } from "./video-api";

type Sql = Pick<SqlStorage, "exec">;
type Window = { start: number; end: number };
export type ParentReplay = {
  job: string;
  seconds: number;
  expected: { parts: number; mapped: true };
  window: Window;
  required: Window;
};

// Check the filtered manifest, not just its first and last timestamps.
// Tolerate floating point arithmetic on adjacent fractional part boundaries.
export function coversRequired(parts: ReplaySpan[], required?: Window) {
  if (required === undefined) return true;
  if (
    !required ||
    !Number.isFinite(required.start) ||
    required.start < 0 ||
    !Number.isFinite(required.end) ||
    required.end <= required.start
  )
    return false;
  let cursor = required.start;
  for (const part of parts) {
    if (part.start > cursor + 1e-9) return false;
    cursor = Math.max(cursor, part.start + part.seconds);
    if (cursor >= required.end - 1e-9) return true;
  }
  return false;
}

// One predicate for viewer markers, direct reads and inherited publication.
// Cached jobs never own an archive, even if a stale receipt claims one.
export const directReplay = `CASE WHEN json_valid(j.coverage) AND json_valid(j.request) AND json_valid(j.quote) THEN
    json_type(j.coverage,'$.replay.parts')='integer' AND json_extract(j.coverage,'$.replay.parts') BETWEEN 1 AND ${replayPartLimit}
    AND json_type(j.coverage,'$.replay.mapped') IN ('true','false')
    AND json_type(j.request,'$.previous') IS NULL AND json_type(j.request,'$.replayParent') IS NULL
    AND coalesce(json_type(j.quote,'$.upgrade'),'false')='false'
   ELSE 0 END`;

// A coaching marker and a media request must agree on the recording clock.
export const publishedReplay = (clock: "?2" | "?3") =>
  `(j.ends_at <= ${clock} AND j.ends_at > j.starts_at
   AND (j.kind IN ('game','playoff','scrimmage') OR (j.kind='practice' AND j.game_id IS NULL))
   AND ${directReplay})`;

type Job = {
  id: string;
  fixture: string;
  kind: string;
  starts_at: number;
  ends_at: number;
  home_ref: string;
  away_ref: string;
  home_name: string;
  away_name: string;
  request: string;
  quote: string;
  coverage: string;
  published: number;
};
type Cut = Window & { id: string; job: string; expires: number };
export type StoredRequest = RunRequest & {
  previous?: { id: string; version?: string };
  replayParent?: string;
  // Set while the job waits for its turn.
  waiting?: 1;
};

function parse<T>(value: string) {
  try {
    return JSON.parse(value) as T;
  } catch {
    return undefined;
  }
}

// Pin the original clock and expiry. The cache count changes on successful
// settlement, so check it separately at each stage.
function snapshot(
  sql: Sql,
  team: string,
  id: string,
  level: "medium" | "deep",
  now: number,
  cached: boolean,
) {
  const j = sql
    .exec<Job>(
      `SELECT j.id,j.fixture,j.kind,j.starts_at,j.ends_at,j.home_ref,j.away_ref,j.home_name,j.away_name,
       j.request,j.quote,j.coverage,${directReplay} published
     FROM hone_jobs j WHERE j.team_id=? AND j.id=? AND j.level=? AND j.state='complete' AND j.active=1
       AND typeof(j.cache)='integer' AND j.cache BETWEEN ? AND ?
       AND j.game_id IS NULL AND j.our_side IS NULL AND j.kind IN ('game','playoff')
       AND j.starts_at<j.ends_at AND j.ends_at<=? AND j.home_ref<>j.away_ref`,
      team,
      id,
      level,
      Number(cached),
      cached ? scoutCacheLimit : 0,
      now,
    )
    .toArray()[0];
  if (!j) return;
  const q = parse<BudgetQuote>(j.quote);
  const request = parse<StoredRequest>(j.request);
  const f = request?.fixture;
  const seconds = j.ends_at - j.starts_at;
  if (
    q?.level !== level ||
    q.jobId !== id ||
    q.teamId !== team ||
    q.fixtureId !== j.fixture ||
    q.upgrade !== (level === "deep") ||
    request?.level !== level ||
    request.id !== id ||
    f?.startsAt !== j.starts_at ||
    !Number.isSafeInteger(f.startsAt) ||
    (f.key !== undefined && (typeof f.key !== "string" || !f.key)) ||
    !Number.isSafeInteger(f.minutes) ||
    f.minutes * 60 !== seconds ||
    f.home !== j.home_ref ||
    f.away !== j.away_ref ||
    request.gameId !== undefined ||
    !Array.isArray(request.feeds) ||
    (level === "deep" &&
      (request.feeds.length ||
        request.recording ||
        q.downloads ||
        q.footageMinutes)) ||
    !jerseyColors(request.assignment?.colors) ||
    !["home", "away"].includes(request.assignment?.expectedSide) ||
    !Array.isArray(request.assignment.numbers) ||
    request.assignment.numbers.length
  )
    return;
  const cuts = sql
    .exec<Cut>(
      `SELECT id,job,source,start,end,at,expires FROM hone_clips c
     WHERE job=? AND angle='rink' AND score>=75 AND at>=0 AND at<?
       AND start<=at AND at<=end AND end>start AND end-start<=60
       AND EXISTS (SELECT 1 FROM hone_reads r WHERE r.clip=c.id AND r.observed IN (0,1)
                   AND r.confidence>=0.8 AND r.at BETWEEN c.start AND c.end)
     ORDER BY id`,
      id,
      seconds,
    )
    .toArray();
  if (!cuts.length) return;
  const { replayParent, ...original } = request;
  const version = sha256Hex(
    new TextEncoder().encode(
      JSON.stringify([team, { ...j, request: original }, cuts]),
    ),
  );
  return { j, request, version, replayParent, seconds, cuts };
}

// Only the original Workshop dispatch may select the Medium parent. Its
// restored request never sends the private binding to the processor.
export function pinParent(
  sql: Sql,
  team: string,
  id: string,
  previous: string,
  now: number,
) {
  const parent = snapshot(sql, team, previous, "medium", now, true);
  sql.exec(
    "UPDATE hone_jobs SET request=json_set(request,'$.previous',json(?)) WHERE team_id=? AND id=?",
    JSON.stringify({ id: previous, version: parent?.version }),
    team,
    id,
  );
}

function binding(
  sql: Sql,
  team: string,
  id: string,
  now: number,
  settling: boolean,
) {
  const deep = snapshot(sql, team, id, "deep", now, false);
  const pin = deep?.request.previous;
  if (
    !deep ||
    !pin ||
    !isMutationId(pin.id) ||
    !pin.version ||
    (!settling && deep.replayParent !== deep.version)
  )
    return;
  const medium = snapshot(sql, team, pin.id, "medium", now, settling);
  if (!medium || medium.version !== pin.version || !medium.j.published) return;
  const parent = medium.j,
    child = deep.j;
  const archive = parse<{ replay?: { parts: number; mapped: boolean } }>(
    parent.coverage,
  )?.replay;
  if (
    archive?.mapped !== true ||
    parent.fixture !== child.fixture ||
    parent.kind !== child.kind ||
    parent.starts_at !== child.starts_at ||
    parent.ends_at !== child.ends_at ||
    parent.home_ref !== child.home_ref ||
    parent.away_ref !== child.away_ref ||
    parent.home_name !== child.home_name ||
    parent.away_name !== child.away_name ||
    medium.request.fixture?.key !== deep.request.fixture?.key ||
    JSON.stringify(medium.request.assignment) !==
      JSON.stringify(deep.request.assignment)
  )
    return;
  return {
    job: pin.id,
    seconds: deep.seconds,
    parts: archive.parts,
    cuts: [...medium.cuts, ...deep.cuts],
    version: deep.version,
  };
}

// Called after evidence and both receipts are durable in the same transaction,
// before releasing the Medium cache. Never consume a producer-supplied parent.
export function retainParent(sql: Sql, team: string, id: string, now: number) {
  const source = binding(sql, team, id, now, true);
  if (source)
    sql.exec(
      "UPDATE hone_jobs SET request=json_set(request,'$.replayParent',?) WHERE team_id=? AND id=?",
      source.version,
      team,
      id,
    );
}

export function parentReplays(
  sql: Sql,
  team: string,
  now: number,
  scouts: ScoutProfile[],
  rows: { job: string; clip: string; inherited: number }[],
  requested?: string | null,
) {
  const grants = new Map<string, ParentReplay>();
  // The legacy clip route never needs an archive. A seek only needs its
  // own pair. The panel can show multiple games in one review.
  if (requested === null) return grants;
  const candidates = rows.filter(
    (r) => r.inherited && (requested === undefined || requested === r.clip),
  );
  if (!candidates.length) return grants;
  // Resolve both ends after the viewer's role, next opponent, and ranking
  // filters. An authorized Deep clip alone grants no Medium context.
  const clips = scouts.flatMap((s) =>
    s.findings.flatMap((f) => f.games.flatMap((g) => g.clips)),
  );
  const visible = new Set(clips.map((c) => c.id));
  const jobs = new Set(
    candidates.filter((r) => visible.has(r.clip)).map((r) => r.job),
  );
  for (const id of jobs) {
    const source = binding(sql, team, id, now, false);
    if (!source) continue;
    const { job, seconds, parts, cuts } = source;
    // Both IDs must survive the current viewer's projection. Don't combine
    // partial permissions from adjacent or overlapping original windows.
    const allowed = cuts.filter((c) => c.expires > now && visible.has(c.id));
    const originals = allowed.filter((c) => c.job === job);
    for (const child of allowed) {
      if (child.job !== id || child.start < 0 || child.end > seconds) continue;
      for (const parent of originals) {
        const start = Math.max(
          0,
          Math.max(child.start, parent.start) - contextSeconds,
        );
        const end = Math.min(
          seconds,
          Math.min(child.end, parent.end) + contextSeconds,
        );
        if (child.start < start || child.end > end) continue;
        const prior = grants.get(child.id);
        if (!prior || end - start > prior.window.end - prior.window.start)
          grants.set(child.id, {
            job,
            seconds,
            expected: { parts, mapped: true },
            window: { start, end },
            required: { start: child.start, end: child.end },
          });
      }
    }
  }
  for (const clip of clips) {
    const parent = grants.get(clip.id);
    if (parent) clip.replay = parent.required;
  }
  return grants;
}
