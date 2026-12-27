import type { Stance } from "../apps/hone/rig/pose";
import { emptyStance, sample } from "../apps/hone/rig/sample";

type Part = {
  xyz: (number[] | null)[];
  how: (string | null)[];
  sure: (number[] | null)[];
};
export type Track = Part & { from: number; stick?: Part };
export type Tracks = Record<string, Track>;

// This adapter takes only the local demo's unpacked drawing arrays. Both the
// shared replay and the drawn example express distance in feet at this point.
function point(
  out: Stance,
  part: Part,
  tick: number,
  offset: number,
  n: number,
) {
  const xyz = part.xyz[tick];
  if (!xyz || xyz.length !== n * 3 || !xyz.every(Number.isFinite)) return false;
  out.points.set(xyz, offset * 3);
  for (let i = 0; i < n; i++) {
    const origin = part.how[tick]?.[i];
    out.as[offset + i] =
      origin === "s" ? 0 : origin === "w" ? 1 : origin === "f" ? 2 : 3;
    out.sure[offset + i] = Math.round(100 * (part.sure[tick]?.[i] ?? 0));
    if (out.as[offset + i] === 3) return false;
  }
  return true;
}
export function readStance(track: Track, tick: number) {
  const out = emptyStance();
  if (!point(out, track, tick, 0, 14)) return null;
  if (track.stick && !point(out, track.stick, tick, 18, 3)) {
    out.as.fill(3, 18);
    out.points.fill(Number.NaN, 54);
    out.sure.fill(0, 18);
  }
  return out;
}

export function readTracks(tracks: Tracks, rate: number) {
  const decoded = new WeakMap<Track, (Stance | null)[]>();
  return (id: string, time: number, exact: boolean, into?: Stance) => {
    const track = tracks[id];
    if (!track?.xyz) return null;
    const f = time * rate - track.from;
    if (f < -0.5 || f >= track.xyz.length - 0.5) return null;
    let list = decoded.get(track);
    if (!list) {
      list = track.xyz.map((row, k) => (row ? readStance(track, k) : null));
      decoded.set(track, list);
    }
    return sample(list, f, into, exact);
  };
}

export { moved } from "../apps/hone/rig/coach";

/** The same two cuts as the local demo's cutter, identified from the open
 * recording so no film time, path ID or private movement is packaged. */
export function highlights(
  tracks: Tracks,
  rate: number,
  duration: number,
  skaters: Set<string>,
) {
  const live = new Uint16Array((duration + 1) * rate);
  const n = 12 * rate;
  let score = -Infinity,
    follow = { id: "", start: 0 };
  for (const [id, track] of Object.entries(tracks)) {
    if (!track.xyz) continue;
    for (const [k, one] of track.xyz.entries())
      if (one) {
        const i = Math.min(track.from + k, live.length - 1);
        live[i] = (live[i] ?? 0) + 1;
      }
    if (!skaters.has(id)) continue;
    for (let i = 0; i <= track.xyz.length - n; i += 5) {
      let good = 0,
        sticks = 0,
        distance = 0;
      let last: number[] | undefined;
      for (let j = i; j < i + n; j++) {
        const row = track.xyz[j];
        if (!row) {
          last = undefined;
          break;
        }
        good += track.how[j]?.split("s").length ?? 1;
        if (track.stick?.xyz[j]) sticks++;
        if (last)
          distance += Math.hypot(
            (row[18] as number) - (last[18] as number),
            (row[19] as number) - (last[19] as number),
          );
        last = row;
      }
      if (!last) continue;
      const near = 1 - (track.xyz[i + n / 2]?.[19] ?? 85) / 85;
      const value =
        (2 * (good - n)) / (14 * n) +
        sticks / n +
        Math.min(distance / 144, 1) +
        0.7 * near;
      if (value > score) {
        score = value;
        follow = { id, start: (track.from + i) / rate };
      }
    }
  }
  let busiest = 0,
    count = -1;
  for (let i = 0; i < live.length - 60 * rate; i += rate) {
    let total = 0;
    for (let j = i; j < i + 60 * rate; j++) total += live[j] ?? 0;
    if (total > count) {
      count = total;
      busiest = i / rate;
    }
  }
  return { follow, busiest };
}

type Point = { x: number; y: number };
// Sample from a single observed run. Once the subject goes out of sight, do
// not connect a later match or jump to a different player's shift.
export function nextRoute(
  now: Point,
  time: number,
  find: (t: number) => Point | null | undefined,
) {
  const samples = [now];
  let last = now;
  for (let i = 1; i <= 20; i++) {
    const point = find(time + i / 10);
    if (
      !point ||
      !Number.isFinite(point.x + point.y) ||
      Math.hypot(point.x - last.x, point.y - last.y) >= 6
    )
      break;
    samples.push(point);
    last = point;
  }
  return samples;
}
