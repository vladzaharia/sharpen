import {
  type ReplayManifest,
  type ReplaySpan,
  type ReplaySpot,
  type ReplayTick,
  type ReplayView,
  validReplayMap,
  viewStretch,
} from "./replay-format";
import {
  printColor,
  printKey,
  printNumber,
  samePrint,
  validColor,
} from "./replay-print";

// A jump into a measured picture. Omit the color when it is unknown.
// Never persist a selection key, track, person or duration.
export type Sighting =
  | [millis: number, jersey: number]
  | [millis: number, jersey: number, color: number];
export const sightingBytes = 128 * 1024;
export const sightingLimit = 6144;

function thin(rows: Sighting[], excess: number, drop: Set<Sighting>) {
  // Keep both endpoints. Prefer the first jump in each large time bucket
  // before filling smaller buckets, even after repeated compaction.
  const levels: Sighting[][] = [];
  let previous = rows[0]?.[0] ?? 0;
  for (const row of rows.slice(1, -1)) {
    // The first differing bit gives the coarsest power-of-two boundary
    // crossed since the previous jump. Game milliseconds fit in 24 bits.
    const level = Math.clz32(previous ^ row[0]);
    const bucket = levels[level];
    if (bucket) bucket.push(row);
    else levels[level] = [row];
    previous = row[0];
  }
  for (let level = levels.length - 1; level >= 0; level--) {
    for (const row of levels[level] ?? []) {
      drop.add(row);
      if (--excess === 0) return;
    }
  }
}

// Fold one completed part into the checkpoint. Only the ordered tuples
// survive an eviction, so the same inputs always make the same choices.
export function appendSightings(
  current: Sighting[],
  part: Sighting[],
): Sighting[] {
  if (current.length + part.length <= sightingLimit) {
    current.push(...part);
    return current;
  }
  const rows = current.concat(part);
  const prints = new Map<number, Sighting[]>();
  for (const row of rows) {
    const key = printKey(row[1], row[2]);
    const group = prints.get(key);
    if (group) group.push(row);
    else prints.set(key, [row]);
  }
  // Reserve the rarest prints first and split unused slots among the rest.
  // Even 100 numbers × 17 colors (including unknown) fit three jumps each.
  // Sort groups only. Each overflow scans the bounded catalog and one part.
  const groups = Array.from(prints.values()).sort(
    (a, b) => a.length - b.length,
  );
  const drop = new Set<Sighting>();
  let remaining = sightingLimit;
  for (const [i, group] of groups.entries()) {
    const quota = Math.floor(remaining / (groups.length - i));
    if (group.length > quota) thin(group, group.length - quota, drop);
    remaining -= Math.min(group.length, quota);
  }
  return rows.filter((row) => !drop.has(row));
}

export function validSightings(
  data: unknown,
  index: ReplayManifest,
): data is Sighting[] {
  if (!index.lens || !Array.isArray(data) || data.length > sightingLimit)
    return false;
  let part = 0;
  let previousMs = -1;
  let previousJersey = -1;
  let previousColor = 0;
  const seen = new Set<number>();
  for (const row of data) {
    if (
      !Array.isArray(row) ||
      (row.length !== 2 && (row.length !== 3 || !validColor(row[2])))
    )
      return false;
    const [ms, jersey, color = 0] = row;
    if (
      !Number.isSafeInteger(ms) ||
      ms < 0 ||
      ms >= index.seconds * 1000 ||
      !Number.isSafeInteger(jersey) ||
      jersey < 0 ||
      jersey > 99 ||
      ms < previousMs
    )
      return false;
    // Two simultaneous readings of one number need distinct known colors.
    if (ms === previousMs) {
      if (jersey < previousJersey) return false;
      if (
        jersey === previousJersey &&
        (!previousColor || color <= previousColor)
      )
        return false;
    }
    // Match Deck.seek: the incoming part wins even at a tiny overlap.
    const at = ms / 1000;
    while ((index.parts[part + 1]?.start ?? Infinity) <= at) {
      seen.clear();
      part++;
    }
    const span = index.parts[part];
    const key = printKey(jersey, color);
    if (!span || span.plain || at < span.start || seen.has(key)) return false;
    // Keep the end exclusive despite floating-point sums like 0.1 + 0.2.
    const end = span.start + span.seconds;
    if (end - at <= Number.EPSILON * end) return false;
    seen.add(key);
    previousMs = ms;
    previousJersey = jersey;
    previousColor = color;
  }
  return true;
}

type Contact = Extract<ReplaySpot, { length: 15 }>;

function clear(spot: Contact, spots: ReplaySpot[], stretch: number) {
  const [, x, y, w, h, rx, ry, quality] = spot;
  // Keep a 2% source inset and room beside the body for a close-up.
  // Leveling a downward-facing Pano cuts more from its upper corners.
  const side = Math.min(x, 3840 - x) - w / 2;
  const top = y - h;
  const bottom = 1920 - y;
  if (
    quality !== 2 ||
    spot[12] !== 1 ||
    side < Math.max(3840 * 0.02, (h * stretch) / 4) ||
    Math.min(top, bottom) < 1920 * 0.02 ||
    side + top < 720 ||
    side + bottom < 240 ||
    (rx !== null &&
      ry !== null &&
      Math.hypot(
        Math.max(0, Math.abs(rx) - 720),
        Math.max(0, Math.abs(ry) - 145),
      ) >= 260)
  )
    return false;
  // Even a weak or unnumbered box can obscure the proposed mark. Keep
  // space around the skates as well as between the two silhouettes.
  for (const other of spots) {
    if (other === spot) continue;
    const [, u, v, ow, oh] = other;
    if (
      samePrint(spot, other) ||
      (Math.abs(x - u) <= (w + ow) / 2 && y >= v - oh && v >= y - h) ||
      Math.hypot(x - u, (y - v) * stretch) <
        Math.max(64, (Math.max(h, oh) * stretch) / 2)
    )
      return false;
  }
  return true;
}

type Run = {
  last: Contact;
  count: number;
  start: number;
};

function gentle(run: Run, spot: Contact, stretch: number) {
  const [id, x, y, w, h, rx, ry] = run.last;
  const [, u, v, ow, oh, px, py] = spot;
  return (
    id === spot[0] &&
    run.last[13] === 1 &&
    Math.hypot(x - u, (y - v) * stretch) <= Math.min(h, oh) * stretch * 0.55 &&
    Math.max(h, oh) <= Math.min(h, oh) * 1.35 &&
    Math.max(w, ow) <= Math.min(w, ow) * 1.8 &&
    (rx === null || ry === null
      ? px === null && py === null
      : px !== null && py !== null && Math.hypot(rx - px, ry - py) <= 72)
  );
}

export function findSightings(
  ticks: ReplayTick[],
  span: ReplaySpan,
  conflicts?: Set<number>,
  view?: ReplayView,
): Sighting[] {
  if (
    span.plain ||
    !Number.isFinite(span.start) ||
    span.start < 0 ||
    span.start + span.seconds > 14400 + 1e-6 ||
    !validReplayMap(ticks, span)
  )
    return [];
  const stretch = viewStretch(view);
  let prior = new Map<number, Run>();
  const best = new Map<number, Run>();
  let previous = -1;
  for (const [i, tick] of ticks.entries()) {
    const us = tick[5] ?? i * 200_000;
    const step = us - previous;
    const current = new Map<number, Run>();
    const spots = tick[4] ?? [];
    // On shared ice the same uniform can belong to two people. A clear
    // simultaneous sighting on distinct tracks vetoes the print for matching
    // across the session, even if another part has an isolated view.
    if (conflicts && spots.length > 1) {
      const visible = new Set<number>();
      for (const spot of spots) {
        if (
          spot.length !== 15 ||
          spot[14] === null ||
          !validColor(spot[8]) ||
          spot[7] !== 2 ||
          !(spot[12] || spot[13])
        )
          continue;
        const key = printKey(spot[14], spot[8]);
        if (visible.has(key)) conflicts.add(key);
        visible.add(key);
      }
    }
    for (const spot of spots) {
      if (
        spot.length !== 15 ||
        spot[14] === null ||
        !clear(spot, spots, stretch)
      )
        continue;
      // An unknown color conflicts with every color in the same picture,
      // but has its own history and cannot extend a known color's run.
      const key = printKey(spot[14], spot[8]);
      const before = prior.get(key);
      // Looks come 5 or 3.75 a second, give or take a picture. Never infer an
      // observation across a gap, a missed contact or a change of local track.
      const run: Run =
        before &&
        step >= 150_000 &&
        step <= 300_000 &&
        gentle(before, spot, stretch)
          ? { ...before, last: spot, count: before.count + 1 }
          : { last: spot, count: 1, start: us };
      current.set(key, run);
      if (run.count >= 3 && run.count > (best.get(key)?.count ?? 0))
        best.set(key, run);
    }
    previous = us;
    prior = current;
  }
  // At least 150 ms until the next measurement leaves over 60 ms after
  // this seek, even when the part starts between integer milliseconds.
  return Array.from(best, ([key, run]): Sighting => {
    const ms = Math.round(span.start * 1000 + run.start / 1000) + 85;
    const jersey = printNumber(key);
    const color = printColor(key);
    return color ? [ms, jersey, color] : [ms, jersey];
  }).sort(([a, x, c = 0], [b, y, d = 0]) => a - b || x - y || c - d);
}
