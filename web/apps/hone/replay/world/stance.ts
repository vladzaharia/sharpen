// A row of the bodies of a game's record, turned into points in space. This is
// the only place that does it, and it is for drawing: nothing that judges, counts
// or moves may take anything from here, and nothing goes back from the page.
import {
  ANKLE,
  type BodyFile,
  type BodyRow,
  bodyMoments,
  stepsAFoot,
} from "../../../../../src/team/coaching/record/body";
import {
  type Kind,
  type SentHead,
  validPart,
  type XY,
} from "../../../../../src/team/coaching/record/form";
import type { GameRecord } from "../../../../../src/team/coaching/record/judge";
import usual from "../../../../../video/vision/record/bodies/usual.json";
import { placeAt } from "./place";

/** 0 seen, 1 worked out, 2 filled in, 3 none. */
const SEEN = 0;
const WORKED = 1;
const FILLED = 2;
const NONE = 3;

export type Stance = {
  /**
   * 21 points, x, y, z in feet on the rink: the 14, right heel and toe, left
   * heel and toe, butt, heel, toe. NaN: no stick.
   */
  points: Float32Array;
  /** One of the 21 each: 0 seen, 1 worked out, 2 filled in, 3 none. */
  as: Uint8Array;
  /** 0 to 100. */
  sure: Uint8Array;
  /** Degrees; turn as a heading on the rink's own axes. */
  head: { turn: number; tip: number; as: number; sure: number };
};

export interface Bodies {
  /**
   * How somebody stands at any time. Null: no place, or a hole in what is known
   * of them. A path with no row gets the usual stance, all marked as filled in.
   * `into` is written over, so that a picture makes no garbage.
   */
  stanceAt(path: number, at: number, into?: Stance): Stance | null;
}

const newStance = (): Stance => ({
  points: new Float32Array(63),
  as: new Uint8Array(21),
  sure: new Uint8Array(21),
  head: { turn: 0, tip: 0, as: NONE, sure: 0 },
});

// The usual skate and stances, the same file the bodies are made with. Where they
// come from: our own rules of how skating works, written by hand, no film, no
// person, no outside data, so no outside licence. A stance is 17 points (the 14,
// butt, heel, toe), x ahead, y to the left, z up, in hundredths of a foot.
// Striding is one stride in eight steps. The skate: feet ahead of the ankle.
// Stride: feet a second from which a skater strides in full. Cadence: whole
// strides a second. Gravity: feet a second each second.

/** The value of one axis of one point of a usual stance, in feet. */
function usualValue(
  kind: Kind,
  striding: number,
  beat: number,
  n: number,
): number {
  if (kind === "goalie") return (usual.goalie[n] ?? 0) / 100;
  const step = (((beat % 1) + 1) % 1) * usual.striding.length;
  const i = Math.floor(step) % usual.striding.length;
  const part = step - Math.floor(step);
  const a = usual.striding[i]?.[n] ?? 0;
  const b = usual.striding[(i + 1) % usual.striding.length]?.[n] ?? 0;
  const still = usual.standing[n] ?? 0;
  return (still + (a + (b - a) * part - still) * striding) / 100;
}

/** Heel and toe of a skate from its ankle: turn and tip in degrees. */
function skate(points: Float32Array, to: number, turn: number, tip: number) {
  const ankle = to === 14 ? 0 : 5;
  const [x, y, z] = [0, 1, 2].map((k) => points[3 * ankle + k] as number) as [
    number,
    number,
    number,
  ];
  const t = (turn * Math.PI) / 180;
  const p = (tip * Math.PI) / 180;
  for (const [i, along] of [usual.heel, usual.toe].entries()) {
    const ahead = along * Math.cos(p) + ANKLE * Math.sin(p);
    const up = along * Math.sin(p) - ANKLE * Math.cos(p);
    points[3 * (to + i)] = x + ahead * Math.cos(t);
    points[3 * (to + i) + 1] = y + ahead * Math.sin(t);
    points[3 * (to + i) + 2] = Math.max(0, z + up);
  }
}

function noStick(into: Stance) {
  into.points.fill(Number.NaN, 54);
  into.as.fill(NONE, 18);
  into.sure.fill(0, 18);
}

/**
 * How anybody of this kind stands at this speed (feet a second), turn (radians a
 * second, left is positive) and place in the stride (in strides). It holds
 * nothing of any person. On the spot 0, 0, facing +x; all of it filled in.
 */
export function usualStance(
  kind: Kind,
  speed: number,
  turn: number,
  beat: number,
  into: Stance = newStance(),
): Stance {
  const striding = Math.max(0, Math.min(1, speed / usual.stride));
  // Into the turn, the whole body as one, so that no bone changes its length.
  const lean = Math.atan(
    0.75 * Math.max(-0.55, Math.min(0.55, (speed * turn) / usual.gravity)),
  );
  const [cos, sin] = [Math.cos(lean), Math.sin(lean)];
  const { points } = into;
  for (let i = 0; i < 17; i++) {
    const x = usualValue(kind, striding, beat, 3 * i);
    const y = usualValue(kind, striding, beat, 3 * i + 1);
    const z = usualValue(kind, striding, beat, 3 * i + 2);
    const n = 3 * (i < 14 ? i : i + 4);
    points[n] = x;
    points[n + 1] = y * cos + z * sin;
    points[n + 2] = z * cos - y * sin;
  }
  // Both skates stay on the ice or above it.
  const under = Math.max(
    ANKLE - (points[2] as number),
    ANKLE - (points[17] as number),
    0,
  );
  for (let i = 0; i < 21; i++)
    if (i < 14 || i > 17)
      points[3 * i + 2] = Math.max(0, (points[3 * i + 2] as number) + under);
  skate(points, 14, 0, 0);
  skate(points, 16, 0, 0);
  into.as.fill(FILLED);
  into.sure.fill(0);
  if (kind === "official" || kind === "other") noStick(into);
  Object.assign(into.head, { turn: 0, tip: 0, as: FILLED, sure: 0 });
  return into;
}

/** One path's minute with the steps added up. */
type Way = {
  from: number;
  size: number;
  /** 42, 4, 2 and 9 lists one after another, `size` values each. */
  body: Int32Array;
  skates: Int32Array;
  head: Int32Array;
  stick: Int32Array | null;
  how: string[];
  sure: string[];
};

function added(lists: number[][], size: number) {
  const all = new Int32Array(lists.length * size);
  for (const [n, steps] of lists.entries()) {
    let at = 0;
    for (const [i, step] of steps.entries()) {
      at += step;
      all[n * size + i] = at;
    }
  }
  return all;
}

const way = (row: BodyRow): Way => {
  const size = row.how[0]?.length ?? 0;
  return {
    from: row.from,
    size,
    body: added(row.body, size),
    skates: added(row.skates, size),
    head: added(row.head, size),
    stick: row.stick && added(row.stick, size),
    how: row.how,
    sure: row.sure,
  };
};

/** The mark of each of the 21 points. */
const MARK = [
  ...Array.from({ length: 14 }, (_, i) => i),
  ...[14, 14, 15, 15, 17, 18, 19],
];
const HEAD = 16;
const STICK_MARK = 17;

/** A moment of one path, by its number in the game. */
type Moment = { way: Way; i: number };

const there = (m: Moment | undefined, n: number): m is Moment =>
  !!m && m.way.how[n]?.[m.i] !== "-";
const kindOfMark = (m: Moment, n: number) => {
  const how = m.way.how[n]?.[m.i];
  return how === "s"
    ? SEEN
    : how === "w"
      ? WORKED
      : how === "f"
        ? FILLED
        : NONE;
};
const sureOfMark = (m: Moment, n: number) => {
  const sign = m.way.sure[n]?.[m.i] ?? "0";
  return there(m, n) ? Number(sign) * 10 + 5 : 0;
};

/**
 * The moments one group of marks is worked out from, at `part` of the way from
 * `b` to `c`: a curve through four, a straight line when an outer one is not
 * there, the nearer one beside a hole, and null in the hole.
 */
type Span = {
  a: Moment | undefined;
  b: Moment;
  c: Moment;
  d: Moment | undefined;
  part: number;
};
function span(
  moment: (k: number) => Moment | undefined,
  k: number,
  part: number,
  mark: number,
): Span | null {
  const b = moment(k);
  const next = part > 0 ? moment(k + 1) : undefined;
  const one = (m: Moment): Span => ({
    a: undefined,
    b: m,
    c: m,
    d: undefined,
    part: 0,
  });
  if (!there(b, mark))
    return part >= 0.5 && there(next, mark) ? one(next) : null;
  if (there(next, mark)) {
    const a = moment(k - 1);
    const d = moment(k + 2);
    const four = there(a, mark) && there(d, mark);
    return {
      a: four ? a : undefined,
      b,
      c: next,
      d: four ? d : undefined,
      part,
    };
  }
  return next && part >= 0.5 ? null : one(b);
}

/** Catmull-Rom between b and c, or a straight line. */
function curve(
  a: number | undefined,
  b: number,
  c: number,
  d: number | undefined,
  t: number,
) {
  if (a === undefined || d === undefined) return b + (c - b) * t;
  return (
    b +
    0.5 *
      t *
      (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)))
  );
}

type Lists = (way: Way) => Int32Array | null;
const BODY: Lists = (way) => way.body;
const SKATES: Lists = (way) => way.skates;
const HEADS: Lists = (way) => way.head;
const STICKS_OF: Lists = (way) => way.stick;
const value = (m: Moment, of: Lists, n: number) =>
  of(m.way)?.[n * m.way.size + m.i] ?? 0;
const blend = ({ a, b, c, d, part }: Span, of: Lists, n: number) =>
  curve(
    a && value(a, of, n),
    value(b, of, n),
    value(c, of, n),
    d && value(d, of, n),
    part,
  );
/** Degrees, the short way from b. */
function turned({ a, b, c, d, part }: Span, of: Lists, n: number) {
  const base = value(b, of, n);
  const near = (m: Moment) => {
    const v = value(m, of, n);
    return v - 360 * Math.round((v - base) / 360);
  };
  return curve(a && near(a), base, near(c), d && near(d), part);
}

/** How a point is known and how sure: the lesser kind, sure from one to the other. */
function known({ b, c, part }: Span, mark: number) {
  return {
    as: Math.max(kindOfMark(b, mark), part > 0 ? kindOfMark(c, mark) : SEEN),
    sure: Math.round(
      sureOfMark(b, mark) + (sureOfMark(c, mark) - sureOfMark(b, mark)) * part,
    ),
  };
}

/** The stance from the moments of the body and of the stick, set on `spot`. */
function fromRow(
  body: Span,
  stick: Span | null,
  [x, y]: XY,
  into: Stance,
): Stance {
  const { points } = into;
  /** Point `i` is known as the mark `n`. */
  const put = (i: number, n: number) => {
    const { as, sure } = known(n < STICK_MARK ? body : (stick as Span), n);
    into.as[i] = as;
    into.sure[i] = sure;
  };
  const move = (point: number, s: Span, of: Lists, n: number) => {
    points[3 * point] = x + blend(s, of, 3 * n) / stepsAFoot;
    points[3 * point + 1] = y + blend(s, of, 3 * n + 1) / stepsAFoot;
    points[3 * point + 2] = Math.max(0, blend(s, of, 3 * n + 2) / stepsAFoot);
  };
  for (let i = 0; i < 14; i++) {
    move(i, body, BODY, i);
    put(i, MARK[i] as number);
  }
  for (const [i, n] of [
    [14, 0],
    [16, 2],
  ] as const) {
    skate(points, i, turned(body, SKATES, n), blend(body, SKATES, n + 1));
    put(i, MARK[i] as number);
    put(i + 1, MARK[i + 1] as number);
  }
  if (stick?.b.way.stick)
    for (let i = 0; i < 3; i++) {
      move(18 + i, stick, STICKS_OF, i);
      put(18 + i, STICK_MARK + i);
    }
  else noStick(into);
  const turn = turned(body, HEADS, 0);
  Object.assign(into.head, {
    turn: turn - 360 * Math.round(turn / 360),
    tip: blend(body, HEADS, 1),
    ...known(body, HEAD),
  });
  return into;
}

/** Turns the usual stance to `heading` (radians) and sets it on `spot`. */
function placed(into: Stance, [x, y]: XY, heading: number) {
  const [cos, sin] = [Math.cos(heading), Math.sin(heading)];
  const { points } = into;
  for (let i = 0; i < 63; i += 3) {
    const [ahead, left] = [points[i] as number, points[i + 1] as number];
    points[i] = x + ahead * cos - left * sin;
    points[i + 1] = y + ahead * sin + left * cos;
  }
  const turn = (heading * 180) / Math.PI;
  into.head.turn = turn - 360 * Math.round(turn / 360);
  return into;
}

/** Feet a second from which somebody's way says where they face. */
const GOING = 2;

/** Speed, heading and turn of a path, from its places alone. */
function going(record: GameRecord, path: number, at: number) {
  const way = (t: number) => {
    const here = placeAt(record, path, t);
    const a = placeAt(record, path, t - 0.3) ?? here;
    const b = placeAt(record, path, t + 0.3) ?? here;
    if (!a || !b) return { speed: 0, heading: 0 };
    const [dx, dy] = [b.at[0] - a.at[0], b.at[1] - a.at[1]];
    return { speed: Math.hypot(dx, dy) / 0.6, heading: Math.atan2(dy, dx) };
  };
  const now = way(at);
  const [before, after] = [way(at - 0.3), way(at + 0.3)];
  let turn = 0;
  if (before.speed >= GOING && after.speed >= GOING) {
    const by = after.heading - before.heading;
    turn = (by - 2 * Math.PI * Math.round(by / (2 * Math.PI))) / 0.6;
  }
  // Standing: as they last went, or as they go next.
  let { heading } = now;
  if (now.speed < GOING) {
    heading = Math.PI / 2;
    for (const step of [-1, -2, -3, -4, -5, 1, 2, 3, 4, 5]) {
      const other = way(at + step);
      if (other.speed >= GOING) {
        heading = other.heading;
        break;
      }
    }
  }
  return { speed: now.speed, heading, turn: Math.max(-3, Math.min(3, turn)) };
}

/**
 * The bodies of the minutes held, by minute. `kindOf` picks the usual stance of
 * a path with no row. Throws on anything out of form.
 */
export function openBodies(
  record: GameRecord,
  files: Record<number, unknown>,
  kindOf: (path: number) => Kind = () => "skater",
): Bodies {
  const minutes = new Map<number, Map<number, Way>>();
  for (const [n, file] of Object.entries(files)) {
    // The form of a body file asks nothing of the head.
    if (!validPart("body", file, {} as SentHead))
      throw new Error("Not a game record");
    const { rows } = file as BodyFile;
    minutes.set(Number(n), new Map(rows.map((row) => [row.id, way(row)])));
  }

  return {
    stanceAt(path, at, into = newStance()) {
      const place = placeAt(record, path, at);
      if (!place) return null;
      const moment =
        (id: number) =>
        (k: number): Moment | undefined => {
          const found = minutes.get(Math.floor(k / bodyMoments))?.get(id);
          const i = found ? (k % bodyMoments) - found.from : -1;
          return found && i >= 0 && i < found.size
            ? { way: found, i }
            : undefined;
        };
      const of = moment(path);
      const k = Math.floor(at * 5 + 1e-6);
      const part = Math.max(0, at * 5 - k);
      const exact = part < 1e-4 ? 0 : part;
      const minute = (m: number) => minutes.get(Math.floor(m / bodyMoments));

      // The end of a path: the last stance for a second while the place is
      // hollow, its sureness falling to nothing.
      if (place.as === "hollow" && !of(k + 1) && minute(k + 1))
        for (let last = k; last >= k - 5; last--) {
          const m = of(last);
          if (!m) continue;
          if (m.i !== m.way.size - 1 || !there(m, 0)) break;
          const left = Math.max(0, 1 - Math.max(0, at - last / 5));
          const body = span(of, last, 0, 0) as Span;
          fromRow(body, span(of, last, 0, STICK_MARK), place.at, into);
          for (let i = 0; i < 21; i++) {
            if (into.as[i] !== NONE) into.as[i] = FILLED;
            into.sure[i] = Math.round((into.sure[i] as number) * left);
          }
          into.head.as = FILLED;
          into.head.sure = Math.round(into.head.sure * left);
          return into;
        }

      if (minute(k)?.has(path)) {
        const body = span(of, k, exact, 0);
        return (
          body && fromRow(body, span(of, k, exact, STICK_MARK), place.at, into)
        );
      }
      const { speed, heading, turn } = going(record, path, at);
      // The stride by the clock, not in step with the next path.
      const beat = at * usual.cadence + path * 0.37;
      usualStance(kindOf(path), speed, turn, beat, into);
      return placed(into, place.at, heading);
    },
  };
}
