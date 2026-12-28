import { filmLimits } from "./film-limits";
import { validColor } from "./replay-print";

/** An archive carries only the source frame and its reframing data.
 * All times are seconds from the same fixture start, including gaps. */
export type ReplayLens = [yaw: number, pitch: number, roll: number];
/** How much of the world the picture holds, in degrees. Named only where it is
 * not the 180 by 90 of a 2:1 film. */
export type ReplayView = [wide: number, high: number];
/** The spans the film program measured. Keep in sync with SPANS in vision/shape.py: a new one lands here first. */
const spans = ["180,90", "180,45"];
/** How high a canvas pixel is beside how wide, in degrees of the picture. */
export const viewStretch = ([wide, high]: ReplayView = [180, 90]) =>
  (2 * high) / wide;
type LegacySpot = [
  local: number,
  x: number,
  y: number,
  width: number,
  height: number,
  rinkX: number | null,
  rinkY: number | null,
  quality: number,
  // Legacy direction hint, or measured jersey colour (0 unknown) on 15-tuples.
  side: number,
  continues: number,
  vx: number,
  vy: number,
];
// Links count measured samples on this camera, with zero at a track end.
// A tentative jersey reading never identifies a person or links two tracks.
export type ReplaySpot =
  | LegacySpot
  | [...LegacySpot, previous: number, next: number, jersey: number | null];
export type ReplayTick = [
  yaw: number,
  pitch: number,
  hfov: number,
  confidence: number,
  spots: ReplaySpot[] | null,
  // Omitted only when the entire file is aligned to its own 5 Hz clock.
  offsetUs?: number,
];
// A flat backup can fill a gap in a panorama. Its pixels have no angular
// calibration and must never receive another camera's map.
export type ReplaySpan = { start: number; seconds: number; plain?: true };
export type ReplayPart = ReplaySpan & { index: number };
export type ReplayIndex = {
  version: 1;
  seconds: number;
  lens?: ReplayLens;
  view?: ReplayView;
  parts: ReplayPart[];
};
export type ReplayManifest = Omit<ReplayIndex, "parts"> & {
  parts: ReplaySpan[];
};
export type ReplayListing = {
  id: string;
  kind?: "game" | "playoff" | "scrimmage" | "practice";
  sessionId?: string;
  /** Only the signed-in player’s current Going choice, never a jersey claim. */
  going?: true;
  myNumber?: number;
  myColor?: number;
  game: string;
  startsAt: number;
  opponent: string;
  seconds: number;
};
export const replayPartLimit = 1024;
/** The most people in one look. One more makes the whole map unreadable. Keep in
 * sync with PEOPLE in vision/detection.py. */
export const lookPeople = 32;
export const movieBytes = 64 * 1024 ** 2;
export const mapBytes = 512 * 1024;
export const manifestBytes = 128 * 1024;
export const contextSeconds = 60;
// A Deep upgrade can only use additional cuts inside retained Medium film.
export const scoutCacheLimit = filmLimits.deep - filmLimits.medium;
export function cachedClipCount(receipt: {
  cache: boolean;
  cachedClips?: number;
}) {
  if (receipt.cache !== true) return 0;
  // Before counts were reported, a packet guaranteed just one usable cut.
  const n = receipt.cachedClips;
  if (n === undefined) return 1;
  return Number.isSafeInteger(n) && n > 0 && n <= scoutCacheLimit ? n : 0;
}
const inside = (v: unknown, lo: number, hi: number): v is number =>
  typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi;
const int = (v: unknown, lo: number, hi: number) =>
  inside(v, lo, hi) && Number.isSafeInteger(v);
const record = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);
export function validReplayManifest(v: unknown): v is ReplayManifest {
  if (
    !record(v) ||
    v.version !== 1 ||
    !inside(v.seconds, 0.001, 14400) ||
    Object.keys(v).some(
      (k) => !["version", "seconds", "lens", "view", "parts"].includes(k),
    )
  )
    return false;
  const { lens, view, parts, seconds } = v;
  if (
    view !== undefined &&
    (lens === undefined ||
      !Array.isArray(view) ||
      view.length !== 2 ||
      !view.every(Number.isSafeInteger) ||
      !spans.includes(view.join()))
  )
    return false;
  if (
    lens !== undefined &&
    (!Array.isArray(lens) ||
      lens.length !== 3 ||
      !inside(lens[0], -180, 180) ||
      !inside(lens[1], -90, 90) ||
      !inside(lens[2], -180, 180))
  )
    return false;
  if (
    !Array.isArray(parts) ||
    parts.length < 1 ||
    parts.length > replayPartLimit
  )
    return false;
  let end = 0;
  for (const p of parts) {
    if (
      !record(p) ||
      (Object.hasOwn(p, "plain")
        ? !lens || p.plain !== true || Object.keys(p).length !== 3
        : Object.keys(p).length !== 2) ||
      !inside(p.start, Math.max(0, end - 1e-6), seconds) ||
      !inside(p.seconds, 0.001, 20.1) ||
      p.start + p.seconds > seconds + 1e-6
    )
      return false;
    end = p.start + p.seconds;
  }
  return true;
}

function spot(s: unknown): s is ReplaySpot {
  return (
    Array.isArray(s) &&
    (s.length === 12 || s.length === 15) &&
    int(s[0], 0, 2147483647) &&
    inside(s[1], 0, 3840) &&
    inside(s[2], 0, 1920) &&
    inside(s[3], 0, 3840) &&
    inside(s[4], 0, 1920) &&
    ((s[5] === null && s[6] === null) ||
      (inside(s[5], -1200, 1200) && inside(s[6], -600, 600))) &&
    int(s[7], 0, 2) &&
    (s.length === 12 ? int(s[8], -1, 1) : s[8] === 0 || validColor(s[8])) &&
    int(s[9], 0, 1) &&
    inside(s[10], -1000, 1000) &&
    inside(s[11], -1000, 1000) &&
    (s.length === 12 ||
      (s[0] > 0 &&
        s[3] > 0 &&
        s[4] > 0 &&
        int(s[12], 0, 12) &&
        int(s[13], 0, 12) &&
        s[9] === (s[12] === 1 ? 1 : 0) &&
        (s[14] === null || int(s[14], 0, 99))))
  );
}
export function validReplayMap(
  value: unknown,
  part: { seconds: number },
): value is ReplayTick[] {
  if (
    !Array.isArray(value) ||
    !value.length ||
    !inside(part.seconds, 0.001, 20.1)
  )
    return false;
  const count = Math.ceil(part.seconds * 5 - 1e-7);
  const timed = Array.isArray(value[0]) && value[0].length === 6;
  // At most one extra observation can straddle the local 5 Hz grid.
  // Unmeasured intervals can each add a blank tick, never extra evidence.
  if (timed ? value.length > count * 2 + 1 : value.length !== count)
    return false;
  const duration = Math.round(part.seconds * 1e6);
  let prior = -1;
  let observed = 0;
  const tracks = new Map<
    number,
    { sample: number; at: number; next: number }
  >();
  const legacy = new Set<number>();
  let cut = -1;
  for (const [sample, t] of value.entries()) {
    if (
      !Array.isArray(t) ||
      t.length !== (timed ? 6 : 5) ||
      !inside(t[0], -90, 90) ||
      !inside(t[1], -10, 75) ||
      !inside(t[2], 23, 94) ||
      !inside(t[3], 0, 100)
    )
      return false;
    const spots = t[4];
    const at = timed ? t[5] : sample * 200_000;
    if (timed) {
      // A continuous measured interval can straddle the movie split. The
      // outgoing exposure precedes the split by at least one microsecond.
      // The same clock applies after the route trims spots to 12 fields.
      const edge = Array.isArray(spots) && spots.length ? 300_000 : 200_000;
      if (
        !int(at, prior + 1, duration - 1) ||
        (prior < 0 ? at >= edge : at - prior > 300_000) ||
        (sample === value.length - 1 && duration - at > edge) ||
        (spots !== null && ++observed > count + 1)
      )
        return false;
      if (prior >= 0 && at - prior < 100_000) cut = sample;
      prior = at;
    }
    if (spots === null) cut = sample;
    else {
      if (!Array.isArray(spots) || spots.length > lookPeople) return false;
      const ids = new Set<number>();
      for (const s of spots) {
        if (!spot(s) || ids.has(s[0])) return false;
        ids.add(s[0]);
        const before = tracks.get(s[0]);
        if (s.length === 12) {
          // A legacy contact consumes the local ID. It cannot count as a
          // missed sample in a pending link, even across the file edge.
          if (before?.next) return false;
          legacy.add(s[0]);
          continue;
        }
        // A link may reach into a neighboring part. Within this one both
        // ends must agree, and only measured samples can bridge a gap.
        if (before) {
          if (
            before.sample < cut ||
            before.next !== s[12] ||
            sample - before.sample !== s[12] ||
            at - before.at > 2_600_000
          )
            return false;
        } else if (s[12] && (s[12] <= sample || cut >= 0 || legacy.has(s[0]))) {
          // First appearance can only refer to a sample before this map.
          return false;
        }
        tracks.set(s[0], { sample, at, next: s[13] });
      }
    }
  }
  // Likewise every unmatched return must reach beyond this map without
  // crossing a known break. The next file can be authorized independently.
  for (const { sample, next } of tracks.values()) {
    if (next && (sample + next < value.length || sample < cut)) return false;
  }
  return true;
}
