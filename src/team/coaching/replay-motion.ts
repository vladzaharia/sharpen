import {
  type ReplayIndex,
  type ReplayPart,
  type ReplaySpot,
  type ReplayTick,
  validReplayMap,
} from "./replay-format";
import { printColor, printNumber, validColor } from "./replay-print";

// No new index or media copy. Project at most 320 seconds from the same
// protected maps the viewer already uses. A page holds one sweater only.
export const motionPageSize = 16;
export type MotionPoint = [
  micros: number,
  local: number,
  x: number | null,
  y: number | null,
  previous: 0 | 1,
  next: 0 | 1,
];
export type MotionPage = {
  part: number;
  jersey: number;
  color: number;
  rows: MotionPoint[];
};
export type LocatedPoint = [number, number, number, number, 0 | 1, 0 | 1];

export function onSheet(x: unknown, y: unknown) {
  return (
    typeof x === "number" &&
    typeof y === "number" &&
    Math.hypot(Math.max(0, Math.abs(x) - 720), Math.max(0, Math.abs(y) - 145)) <
      280
  );
}
export function located(p: MotionPoint): p is LocatedPoint {
  return p[2] !== null && p[3] !== null;
}
function pick(spots: ReplaySpot[] | null, jersey: number, color: number) {
  let choice: ReplaySpot | undefined;
  for (const s of spots ?? []) {
    if (s.length !== 15 || s[14] !== jersey) continue;
    if (!s[8]) return;
    if (s[8] !== color) continue;
    if (choice) return;
    choice = s;
  }
  return choice?.[7] === 2 ? choice : undefined;
}

const start = (part: ReplayPart) => Math.round(part.start * 1e6);
const end = (part: ReplayPart) => start(part) + Math.round(part.seconds * 1e6);
const joined = (a?: ReplayPart, b?: ReplayPart) =>
  !!(
    a &&
    b &&
    !a.plain &&
    !b.plain &&
    a.index + 1 === b.index &&
    end(a) === start(b)
  );

function project(
  index: ReplayIndex,
  part: ReplayPart,
  ticks: ReplayTick[],
  jersey: number,
  color: number,
) {
  const picks = ticks.map((t) => pick(t[4], jersey, color));
  const out: MotionPoint[] = [];
  const offset = start(part);
  const following = index.parts[part.index + 1];
  for (const [i, s] of picks.entries()) {
    if (!s) continue;
    const micros = offset + (ticks[i]?.[5] ?? i * 200000);
    // The deck also gives the incoming part precedence on tiny overlaps.
    if (following && micros >= start(following)) continue;
    const prev =
      i === 0
        ? joined(index.parts[part.index - 1], part)
        : picks[i - 1]?.[0] === s[0];
    const next =
      i === picks.length - 1
        ? joined(part, following)
        : picks[i + 1]?.[0] === s[0];
    // A box above the boards is not a rink coordinate. Keep only a
    // camera sighting when there is no calibrated skate position.
    const x = s[5],
      y = s[6];
    const ice = onSheet(x, y);
    out.push([
      micros,
      s[0],
      ice ? x : null,
      ice ? y : null,
      prev && s[12] === 1 ? 1 : 0,
      next && s[13] === 1 ? 1 : 0,
    ]);
  }
  return out;
}

export function motionSelection(first: number, jersey: number, color: number) {
  return (
    Number.isSafeInteger(first) &&
    first >= 0 &&
    first % motionPageSize === 0 &&
    Number.isSafeInteger(jersey) &&
    jersey >= 0 &&
    jersey < 100 &&
    validColor(color)
  );
}

// Check both sides of every part boundary. Even a brief part with no
// usable measurements is a cut. Page ends stay tentative until joined.
export function appendMotion(rows: MotionPoint[], batch: MotionPoint[]) {
  const a = rows.at(-1);
  const b = batch[0];
  if (!a || !b || !continuous(a, b)) {
    if (a) a[5] = 0;
    if (b) b[4] = 0;
  }
  rows.push(...batch);
}

export async function movement(
  index: ReplayIndex,
  first: number,
  jersey: number,
  color: number,
  read: (part: number) => Promise<unknown>,
): Promise<MotionPage | undefined> {
  if (
    !index.lens ||
    first >= index.parts.length ||
    !motionSelection(first, jersey, color)
  )
    return;
  const parts = index.parts.slice(first, first + motionPageSize);
  const rows: MotionPoint[] = [];
  // Bound simultaneous JSON decodes independently of game length.
  for (let i = 0; i < parts.length; i += 4) {
    const group = await Promise.all(
      parts.slice(i, i + 4).map(async (p) => {
        if (p.plain) return [];
        const ticks = await read(p.index);
        if (!validReplayMap(ticks, p)) return;
        return project(index, p, ticks, jersey, color);
      }),
    );
    for (const [j, batch] of group.entries()) {
      if (!batch) return;
      if (i + j === 0) rows.push(...batch);
      else appendMotion(rows, batch);
    }
  }
  return { part: first, jersey, color, rows };
}

export function validMotionPage(
  value: unknown,
  index: ReplayIndex,
  first: number,
  key: number,
): value is MotionPage {
  if (
    !index.lens ||
    first >= index.parts.length ||
    !value ||
    typeof value !== "object" ||
    !motionSelection(first, printNumber(key), printColor(key))
  )
    return false;
  const page = value as MotionPage;
  if (
    page.part !== first ||
    page.jersey !== printNumber(key) ||
    page.color !== printColor(key) ||
    !Array.isArray(page.rows) ||
    page.rows.length > motionPageSize * 102
  )
    return false;
  let prior = -1,
    i = first,
    count = 0;
  for (const p of page.rows) {
    if (!Array.isArray(p) || p.length !== 6) return false;
    const [t, k, x, y, a, b] = p;
    if (
      !Number.isSafeInteger(t) ||
      t <= prior ||
      !Number.isSafeInteger(k) ||
      k <= 0 ||
      k > 2147483647 ||
      !((x === null && y === null) || onSheet(x, y)) ||
      (a !== 0 && a !== 1) ||
      (b !== 0 && b !== 1)
    )
      return false;
    for (
      let next = index.parts[i + 1];
      next && t >= start(next);
      next = index.parts[i + 1]
    ) {
      count = 0;
      i++;
    }
    const part = index.parts[i];
    if (
      i >= first + motionPageSize ||
      !part ||
      part.plain ||
      part.index !== i ||
      t < start(part) ||
      t >= end(part) ||
      ++count > Math.ceil(part.seconds * 5 - 1e-7) + 1
    )
      return false;
    prior = t;
  }
  return true;
}

// A contiguous skate line needs reciprocal direct evidence. A repeated
// number across shifts can contribute to the map but cannot close a gap.
export function continuous(a: MotionPoint, b: MotionPoint) {
  const us = b[0] - a[0];
  return (
    a[1] === b[1] && a[5] === 1 && b[4] === 1 && us >= 100000 && us <= 300000
  );
}
