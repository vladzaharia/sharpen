import { InputError } from "../../errors";
import { iceRoster } from "./ice-roster";
import {
  printColor,
  printKey,
  printNumber,
  shirtColors,
  validColor,
} from "./replay-print";
import { type Sighting, sightingLimit } from "./replay-sightings";
import { isMetric, sightingTimes, topics } from "./topics";
import type { AnalysisResult, ReviewedClip } from "./video-api";

type Sql = Pick<SqlStorage, "exec">;
export type IceInk = {
  number: number;
  color: number;
  at: number;
  more?: number[];
  goalie: false;
  automatic?: true;
  /**
   * Who gave it up: they get their figures back when they take it again. `true` once a second person had it or nobody
   * may be named here any more: then nobody gets figures by taking it.
   */
  released?: string | true;
  /** The account of the Captain or Alternate who last said whose it is, and when. */
  by?: { id: string; at: number };
};

export function printed(n: unknown): n is number {
  return typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 99;
}

// A practice or drop-in can precede its roster. Preserve only independently
// attested skater reads. Never turn a rejected wearer into a public team cue.
export function iceRead(c: ReviewedClip, r: ReviewedClip["reads"][number]) {
  return (
    r &&
    isMetric(r.metric) &&
    topics[r.metric].kind === "own" &&
    c.angle === "rink" &&
    r.side === "home" &&
    typeof r.observed === "boolean" &&
    r.confidence >= 0.8 &&
    r.confidence <= 1 &&
    r.sideConfidence >= 0.9 &&
    r.sideConfidence <= 1 &&
    printed(r.number) &&
    validColor(r.sweater) &&
    (r.numberConfidence ?? 0) >= 0.92 &&
    (r.numberConfidence ?? 0) <= 1 &&
    !r.unit?.length &&
    !!sightingTimes(c, r.seenAt)
  );
}

type Print = IceInk & { last: number; reviewed: boolean; times: number[] };

// Give the wearer a few places to check the match, even without a coaching
// read. Only use actual sightings. The gaps are not measured time on ice.
function otherSightings({ at, last, times }: Print) {
  if (last - at < 30) return;
  const middle = (at + last) / 2;
  let best: number | undefined;
  for (const t of times) {
    if (t - at < 30 || last - t < 30) continue;
    if (
      best === undefined ||
      Math.abs(t - middle) < Math.abs(best - middle) ||
      (Math.abs(t - middle) === Math.abs(best - middle) && t < best)
    )
      best = t;
  }
  return best === undefined ? [last] : [best, last];
}

// Workshop records prints once, atomically with the accepted receipt. Map
// jumps already require three consecutive, clear, connected measurements.
// For an automatic match require two separated jumps or an independent
// two-reader sighting. A single clear jump is available for manual matching.
export function settleIcePrints(
  sql: Sql,
  team: string,
  job: string,
  seconds: number,
  result: AnalysisResult,
  sightings: Sighting[] = [],
  conflicts: number[] = [],
) {
  const rows = new Map<number, Print>();
  function add(number: number, color: number, at: number, reviewed: boolean) {
    if (
      !printed(number) ||
      !validColor(color) ||
      !Number.isFinite(at) ||
      at < 0 ||
      at >= seconds
    )
      return;
    const key = printKey(number, color);
    const prior = rows.get(key);
    if (prior) {
      prior.last = Math.max(prior.last, at);
      prior.at = Math.min(prior.at, at);
      prior.reviewed ||= reviewed;
      prior.times.push(at);
    } else
      rows.set(key, {
        number,
        color,
        at,
        last: at,
        goalie: false,
        reviewed,
        times: [at],
      });
  }
  if (!Array.isArray(sightings) || sightings.length > sightingLimit)
    throw new InputError("Check the recording.");
  if (
    !Array.isArray(conflicts) ||
    conflicts.length > 100 * (shirtColors.length - 1) ||
    conflicts.some(
      (key) =>
        !Number.isSafeInteger(key) ||
        !validColor(printColor(key)) ||
        !printed(printNumber(key)),
    )
  )
    throw new InputError("Check the recording.");
  const shared = new Set(conflicts);
  for (const row of sightings) {
    if (!Array.isArray(row) || !Number.isInteger(row[0]) || !validColor(row[2]))
      continue;
    add(row[1], row[2], row[0] / 1000, false);
  }
  if (!Array.isArray(result.clips) || result.clips.length > result.reviewed)
    throw new InputError("Check the recording.");
  for (const c of result.clips) {
    if (!Array.isArray(c?.reads) || c.score < 75 || c.end > seconds) continue;
    for (const r of c.reads) {
      if (
        iceRead(c, r) &&
        printed(r.number) &&
        validColor(r.sweater) &&
        r.seenAt
      )
        add(r.number, r.sweater, r.seenAt[0], true);
    }
  }
  const candidates = [...rows.values()].sort(
    (a, b) =>
      Number(b.reviewed) - Number(a.reviewed) ||
      b.last - b.at - (a.last - a.at) ||
      a.at - b.at ||
      a.number - b.number ||
      a.color - b.color,
  );
  // A competing color outside the retained list must still veto an assignment.
  const matches = new Map(
    iceRoster(sql, team, [
      ...candidates,
      ...conflicts.map((k) => ({
        number: printNumber(k),
        color: printColor(k),
      })),
    ]).map((p) => [printKey(p.number, p.color), p.personId]),
  );
  // Somebody can ask to be forgotten while their session is being reviewed.
  const forgotten = new Set(
    sql
      .exec<{ person_id: string }>("SELECT person_id FROM lineup_excluded")
      .toArray()
      .map((row) => row.person_id),
  );
  const inks: IceInk[] = [];
  const keys = new Map<number, boolean>();
  for (const candidate of candidates) {
    if (inks.length >= 50) break;
    const { number, color, at, last, reviewed } = candidate;
    const key = printKey(number, color);
    if (shared.has(key)) continue;
    const person = matches.get(key);
    const ink: IceInk = { number, color, at, goalie: false };
    const more = otherSightings(candidate);
    if (more) ink.more = more;
    // The map offers one jump per 20-second file. A short run crossing
    // a file boundary can supply both jumps from the same look. For
    // map-only matches require a full part of elapsed time between them.
    const separated = Math.round(last * 1000) - Math.round(at * 1000) >= 20_000;
    if (person && !forgotten.has(person) && (reviewed || separated)) {
      sql.exec(
        "INSERT INTO hone_numbers(job,person_id,number,goalie,color) VALUES(?,?,?,0,?)",
        job,
        person,
        number,
        color,
      );
      ink.automatic = true;
    }
    keys.set(key, false);
    inks.push(ink);
  }
  // Matching sees the same immutable list as the sessionSweater SQL guard.
  // The processor received an empty list and will never see account links.
  sql.exec(
    "UPDATE hone_jobs SET request=json_set(request,'$.assignment.numbers',json(?)) WHERE id=? AND team_id=? AND state='running'",
    JSON.stringify(inks),
    job,
    team,
  );
  return keys;
}
