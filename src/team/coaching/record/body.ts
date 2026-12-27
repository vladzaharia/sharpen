// Bodies in a game's record: how everybody stood, five moments a second.
// video/vision/record/body.py holds the same types, limits and checks. A change
// goes into both, and into the made-up bodies both are tested on. Here is the
// form only: a body is opened by the page's drawing and by nothing else, so
// nothing here turns a row into points.
// form.ts holds the head, the files and the counts; this file takes only types.
import type { Loaded, PathMinute, PathRow } from "./form";

export type BodyRow = {
  /** The path, as in places. */
  id: number;
  /** The first moment, 0 to 299. */
  from: number;
  /**
   * 42 lists: x, y, z of the 14 points; the first value whole, then steps; in
   * 0.05 ft from the place, z up from the ice.
   */
  body: number[][];
  /**
   * Right turn, right tip, left turn, left tip; whole degrees in threes, then
   * steps; the turn does not jump at 360.
   */
  skates: number[][];
  /** Turn and tip, as the skates. */
  head: number[][];
  /** 9 lists: butt, heel, toe, as body. null: no stick on this path. */
  stick: number[][] | null;
  /** 20 marks: the 14 points, right skate, left skate, head, butt, heel, toe. s, w, f or -. */
  how: string[];
  /** The same 20; "0" to "9": 7 means 70 to 79 of 100. */
  sure: string[];
};
/** One minute. */
export type BodyFile = { v: 1; rows: BodyRow[] };

/** A minute. Moment k is moment 2k of places. */
export const bodyMoments = 300;
/** Moments, over all paths of a minute. */
export const maxBodyMoments = 7_500;
/** A step is 0.05 ft. */
export const stepsAFoot = 20;

export const POINTS = [
  ...["r_ankle", "r_knee", "r_hip", "l_hip", "l_knee", "l_ankle"],
  ...["neck", "head", "r_wrist", "r_elbow", "r_shoulder"],
  ...["l_shoulder", "l_elbow", "l_wrist"],
] as const;
export const LINES: readonly (readonly [number, number])[] = [
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 4],
  [4, 5],
  [8, 9],
  [9, 10],
  [10, 11],
  [11, 12],
  [12, 13],
  [10, 2],
  [11, 3],
  [6, 7],
];
export const STICK = ["butt", "heel", "toe"] as const;

// Where the lengths come from: our own drawn figure at size 1 (run/body/src/draw.py),
// set by hand by us, no person and no outside data, so no outside licence. In meters
// there, times FT here. Constants: never a stretch of anybody's movement.
const FT = 3.28084;
const HIP = 0.11 * FT;
const THIGH = 0.45 * FT;
const SHANK = 0.44 * FT;
const SHOULDER = 0.2 * FT;
const UPPER = 0.3 * FT;
const FORE = 0.27 * FT;
const HEAD = 0.29 * FT;
// The neck stands 0.10 above the trunk, the shoulders 0.20 aside and 0.02 below it.
const NECK_SHOULDER = Math.sqrt(0.2 * 0.2 + 0.12 * 0.12) * FT;
/** Above the ice. */
export const ANKLE = 0.12 * FT;
export const BLADE = 0.29 * FT;
/** The usual ones, butt to heel. */
export const STICKS = { skater: 4.73, goalie: 4.26 } as const;

/** The one usual size: two points and the feet between them. Every body has it. */
export const USUAL: readonly (readonly [number, number, number])[] = [
  [0, 1, SHANK],
  [1, 2, THIGH],
  [2, 3, 2 * HIP],
  [3, 4, THIGH],
  [4, 5, SHANK],
  [8, 9, FORE],
  [9, 10, UPPER],
  [10, 11, 2 * SHOULDER],
  [11, 12, UPPER],
  [12, 13, FORE],
  [6, 7, HEAD],
  [6, 10, NECK_SHOULDER],
  [6, 11, NECK_SHOULDER],
];
/** Feet: what rounding can do to a length, and a little. */
export const SLACK = 0.12;

// Two points, and the least and most feet between them.
type Bone = readonly [a: number, b: number, low: number, high: number];
const BONES: Bone[] = [
  ...USUAL.map(
    ([a, b, length]): Bone => [a, b, length - SLACK, length + SLACK],
  ),
  [10, 2, 1.3, 1.75], // The trunk bends.
  [11, 3, 1.3, 1.75],
];
// One of the usual sticks, the same through a row, and its blade.
const STICK_BONES = Object.values(STICKS).map((length): Bone[] => [
  [0, 1, length - SLACK, length + SLACK],
  [1, 2, 0.8, 1.1],
]);

// In steps: how far to a side of the place, then from and to above the ice.
type Limits = readonly (readonly [number, number])[];
const BODY: Limits = [
  [-140, 140],
  [-140, 140],
  [-6, 160],
];
const HELD: Limits = [
  [-200, 200],
  [-200, 200],
  [-6, 240],
];
/** A turn, a tip. */
const ANGLES: Limits = [
  [-36_000, 36_000],
  [-90, 90],
];
const FIELDS = [
  ...["id", "from", "body", "skates"],
  ...["head", "stick", "how", "sure"],
];

const lists = (v: unknown, count: number, size: number): v is number[][] =>
  Array.isArray(v) &&
  v.length === count &&
  v.every(
    (one) =>
      Array.isArray(one) && one.length === size && one.every(Number.isInteger),
  );

const texts = (v: unknown, size: number, signs: RegExp): v is string[] =>
  Array.isArray(v) &&
  v.length === 20 &&
  v.every(
    (one) => typeof one === "string" && one.length === size && signs.test(one),
  );

/** The values after adding the steps, or nothing where one leaves its limits. */
function summed(all: number[][], limits: Limits): number[][] | undefined {
  let good = true;
  const values = all.map((one, i) => {
    const [low, high] = limits[i % limits.length] ?? [0, 0];
    let at = 0;
    return one.map((step) => {
      at += step;
      good &&= at >= low && at <= high;
      return at;
    });
  });
  return good ? values : undefined;
}

/** Whether every bone of one moment is as long as it may be. */
const long = (values: number[][], i: number, bones: Bone[]) =>
  bones.every(([a, b, low, high]) => {
    let d = 0;
    for (let k = 0; k < 3; k++)
      d += ((values[3 * a + k]?.[i] ?? 0) - (values[3 * b + k]?.[i] ?? 0)) ** 2;
    const feet = Math.sqrt(d) / stepsAFoot;
    return feet >= low && feet <= high;
  });

/** One path's minute. Its id, its from and its number of moments are counted already. */
function goodRow(row: Record<string, unknown>): boolean {
  if (
    Object.keys(row).length !== FIELDS.length ||
    !FIELDS.every((name) => Object.hasOwn(row, name))
  )
    return false;
  const size = (row.body as unknown[][])[0]?.length ?? 0;
  const { body: steps, skates, head, stick, how, sure } = row;
  if (
    !lists(steps, 42, size) ||
    !lists(skates, 4, size) ||
    !lists(head, 2, size) ||
    !(stick === null || lists(stick, 9, size)) ||
    !texts(how, size, /^[swf-]+$/) ||
    !texts(sure, size, /^[0-9]+$/)
  )
    return false;
  const body = summed(steps, BODY);
  const feet = summed(skates, ANGLES);
  const nod = summed(head, ANGLES);
  const held = summed(stick ?? [], HELD);
  if (!body || !feet || !nod || !held) return false;
  if ([...feet, ...nod].some((one) => one.some((n) => n % 3 !== 0)))
    return false;

  const is = (mark: number, i: number) => how[mark]?.[i] === "-";
  // A moment is whole or not there; the stick alone may be away.
  for (let i = 0; i < size; i++) {
    const gone = is(0, i);
    const away = is(17, i);
    for (let mark = 0; mark < 20; mark++)
      if (is(mark, i) !== (mark < 17 ? gone : away)) return false;
    if ((gone || stick === null) && !away) return false;
  }

  // A path on which nothing was seen has no row.
  if (/^-+$/.test(how[0] ?? "")) return false;

  // At "-" nothing is added and nothing is claimed.
  const marks = [
    ...Array.from({ length: 14 }, (_, i) => steps.slice(3 * i, 3 * i + 3)),
    skates.slice(0, 2),
    skates.slice(2),
    head,
    ...Array.from(
      { length: 3 },
      (_, i) => stick?.slice(3 * i, 3 * i + 3) ?? [],
    ),
  ];
  const told = marks.every((of, mark) => {
    for (let i = 0; i < size; i++)
      if (
        is(mark, i) &&
        (sure[mark]?.[i] !== "0" || of.some((one) => one[i] !== 0))
      )
        return false;
    return true;
  });
  if (!told) return false;

  const moments = Array.from({ length: size }, (_, i) => i);
  return (
    moments.every((i) => is(0, i) || long(body, i, BONES)) &&
    STICK_BONES.some((bones) =>
      moments.every((i) => is(17, i) || long(held, i, bones)),
    )
  );
}

/**
 * The versions of a file, and what checks one of its rows. A second one is a
 * line here and in body.py; every one has rows with id, from, body and how.
 */
export const BODIES: Record<number, (row: Record<string, unknown>) => boolean> =
  { 1: goodRow };

/** Only paths of that minute, none of kind other, and nothing without a place. */
export function bodyFits(files: Record<number, unknown>, parts: Loaded) {
  const paths = (parts.paths?.[0] ?? []) as PathRow[];
  const kinds = new Map(paths.map(([id, kind]) => [id, kind]));
  return Object.entries(files).every(([n, file]) => {
    const near = (parts.places?.[Number(n)] ?? []) as PathMinute[];
    const ways = new Map(near.map((way) => [way.id, way]));
    return (file as BodyFile).rows.every((row) => {
      const way = ways.get(row.id);
      if (!way || (kinds.get(row.id) ?? "other") === "other") return false;
      const size = row.how[0]?.length ?? 0;
      const first = 2 * row.from - way.from;
      if (first < 0 || first + 2 * (size - 1) >= way.how.length) return false;
      for (let i = 0; i < size; i++)
        if (
          way.how[first + 2 * i] === "-" &&
          row.how.some((mark) => mark[i] !== "-")
        )
          return false;
      return true;
    });
  });
}
