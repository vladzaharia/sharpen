/** An archive carries only the source frame and its reframing data.
 * All times are seconds from the same fixture start, including gaps. */
export type ReplayLens = [yaw: number, pitch: number, roll: number];
export type ReplaySpot = [
  local: number,
  x: number,
  y: number,
  width: number,
  height: number,
  rinkX: number | null,
  rinkY: number | null,
  quality: number,
  side: number,
  continues: number,
  vx: number,
  vy: number,
];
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
  parts: ReplayPart[];
};
export type ReplayManifest = Omit<ReplayIndex, "parts"> & {
  parts: ReplaySpan[];
};
export type ReplayListing = {
  id: string;
  game: string;
  startsAt: number;
  opponent: string;
  seconds: number;
};
export const replayPartLimit = 1024;
export const movieBytes = 64 * 1024 ** 2;
export const mapBytes = 512 * 1024;
export const manifestBytes = 128 * 1024;
export const contextSeconds = 60;
// The processor packs at most 20 additional cuts inside retained scout film.
export const scoutCacheLimit = 20;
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
      (k) => !["version", "seconds", "lens", "parts"].includes(k),
    )
  )
    return false;
  const { lens, parts, seconds } = v;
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
    s.length === 12 &&
    int(s[0], 0, 2147483647) &&
    inside(s[1], 0, 3840) &&
    inside(s[2], 0, 1920) &&
    inside(s[3], 0, 3840) &&
    inside(s[4], 0, 1920) &&
    ((s[5] === null && s[6] === null) ||
      (inside(s[5], -1200, 1200) && inside(s[6], -600, 600))) &&
    int(s[7], 0, 2) &&
    int(s[8], -1, 1) &&
    int(s[9], 0, 1) &&
    inside(s[10], -1000, 1000) &&
    inside(s[11], -1000, 1000)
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
  for (const t of value) {
    if (
      !Array.isArray(t) ||
      t.length !== (timed ? 6 : 5) ||
      !inside(t[0], -90, 90) ||
      !inside(t[1], -10, 75) ||
      !inside(t[2], 23, 94) ||
      !inside(t[3], 0, 100) ||
      (t[4] !== null &&
        (!Array.isArray(t[4]) ||
          t[4].length > 24 ||
          !t[4].every(spot) ||
          new Set(t[4].map((x) => x[0])).size !== t[4].length))
    )
      return false;
    if (!timed) continue;
    const at = t[5];
    if (
      !int(
        at,
        prior + 1,
        Math.min(duration - 1, prior < 0 ? 199_999 : prior + 300_000),
      )
    )
      return false;
    if (t[4] !== null && ++observed > count + 1) return false;
    prior = at;
  }
  return !timed || duration - prior <= 200_000;
}
