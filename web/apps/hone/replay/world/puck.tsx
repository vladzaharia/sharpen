// The puck: where it is at a moment of the record, and how it is drawn. The
// view from above and 3D draw it as elements, the film on its canvas, all from
// the same measures. It is never taken by a finger and never read aloud.

import type {
  SentHead,
  XY,
} from "../../../../../src/team/coaching/record/form";
import type { GameRecord } from "../../../../../src/team/coaching/record/judge";
import type { Mark, Point } from "../lens";
import { camPlace, ofRink, type V3 } from "./camera";

/** `solid` is 1 for a puck that is there and 0 for a place that is not sure;
 * `tail` is where it came from, the latest first. Places are the record's. */
export type PuckNow<P = XY> = { at: P; solid: number; tail: P[] };

/** Moments of the record in a second, and how many the tail goes back. */
const RATE = 10;
const TAIL = 5;

/** The puck at any time, between the record's ten places a second. With
 * `still`, for reduced motion, it changes at once from faint to solid. */
export function puckAt(
  record: Pick<GameRecord, "puck">,
  time: number,
  still = false,
): PuckNow | null {
  const spot = (moment: number) => record.puck(moment / RATE);
  const place = (moment: number) => {
    const first = Math.floor(moment + 1e-6);
    const part = Math.max(0, moment - first);
    const a = spot(first);
    const b = part > 0.01 ? spot(first + 1) : null;
    const near = part < 0.5 ? a : (b ?? a);
    if (!near) return null;
    const [from, to] = [a ?? near, b ?? a ?? near];
    const at: XY = [
      from.x + (to.x - from.x) * part,
      from.y + (to.y - from.y) * part,
    ];
    return { at, there: near.as === "seen", first, part };
  };
  const moment = time * RATE;
  const now = place(moment);
  if (!now) return null;
  const { at, there, first, part } = now;
  // A change of how sure it is passes over two tenths of a second.
  const level = (m: number) => {
    const found = spot(m);
    return found ? Number(found.as === "seen") : Number(there);
  };
  const solid = still
    ? Number(there)
    : (level(first - 1) * (1 - part) + level(first) + level(first + 1) * part) /
      2;
  const tail: XY[] = [];
  for (let back = 1; there && back <= TAIL; back++) {
    const before = place(moment - back);
    if (!before?.there) break;
    tail.push(before.at);
  }
  return { at, solid, tail };
}

/** Whether this reader asks for less motion. */
export const stillness = () =>
  typeof matchMedia === "function" &&
  matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The panorama's pixel that shows a place on the ice: the record's camera run
 * backwards. */
export function onFilm(head: SentHead, place: XY): Mark | null {
  const from = camPlace(head);
  const to = ofRink(place, head.rink);
  const [ox, oy, oz] = to.map((n, i) => n - (from[i] ?? 0)) as V3;
  const { yaw, pitch, roll } = head.cam;
  // World axes to the camera's: across, down and depth.
  const [a, d, z] = [ox, -oy, -oz];
  const rx = Math.cos(yaw) * a - Math.sin(yaw) * z;
  const pz = Math.sin(yaw) * a + Math.cos(yaw) * z;
  const ry = Math.cos(pitch) * d + Math.sin(pitch) * pz;
  const depth = -Math.sin(pitch) * d + Math.cos(pitch) * pz;
  const x = Math.cos(roll) * rx + Math.sin(roll) * ry;
  const y = -Math.sin(roll) * rx + Math.cos(roll) * ry;
  const lon = Math.atan2(x, depth);
  const lat = Math.asin(y / Math.hypot(x, y, depth));
  const mark = {
    x: (0.5 + lon / Math.PI) * 3840 - 0.5,
    y: (0.5 + (2 * lat) / Math.PI) * 1920 - 0.5,
  };
  return mark.x >= 0 && mark.x < 3840 && mark.y >= 0 && mark.y < 1920
    ? mark
    : null;
}

/** The puck on the film at a time, in the panorama's pixels. */
export type FilmPuck = (
  seconds: number,
  still: boolean,
) => PuckNow<Mark> | null;

export const filmPuck =
  (record: GameRecord, head: SentHead): FilmPuck =>
  (seconds, still) => {
    const found = puckAt(record, seconds, still);
    const at = found && onFilm(head, found.at);
    if (!found || !at) return null;
    const tail: Mark[] = [];
    for (const place of found.tail) {
      const mark = onFilm(head, place);
      if (!mark) break;
      tail.push(mark);
    }
    return { at, solid: found.solid, tail };
  };

const INK = "#05080a";
const RIM = "#ffffff";
const strength = (solid: number) => 0.45 + 0.55 * solid;

/** The tail's stretches from the puck back, thinner and paler as they age. */
function stretches({ at, tail }: PuckNow<Point>, r: number) {
  return tail.map((to, i) => {
    const age = 1 - i / TAIL;
    return {
      from: i ? (tail[i - 1] as Point) : at,
      to,
      width: r * (0.3 + 0.9 * age),
      alpha: 0.15 + 0.6 * age,
    };
  });
}

/** Drawn over everybody, in the picture's own pixels. `flat` is how far it
 * lies down: 1 seen from straight above. */
export function PuckMark({
  puck,
  r,
  flat = 1,
}: {
  puck: PuckNow<Point>;
  r: number;
  flat?: number;
}) {
  const [x, y] = puck.at;
  const lines = stretches(puck, r);
  return (
    <g
      pointerEvents="none"
      data-puck={puck.solid < 0.5 ? "faint" : "there"}
      opacity={strength(puck.solid)}
    >
      {[
        { color: RIM, more: 2 },
        { color: INK, more: 0 },
      ].map(({ color, more }) => (
        <g key={color} stroke={color} strokeLinecap="round">
          {lines.map(({ from, to, width, alpha }, i) => (
            <line
              // biome-ignore lint/suspicious/noArrayIndexKey: a puck at rest gives stretches the same ends
              key={i}
              x1={from[0]}
              y1={from[1]}
              x2={to[0]}
              y2={to[1]}
              strokeWidth={width + more}
              strokeOpacity={alpha}
            />
          ))}
        </g>
      ))}
      <ellipse cx={x} cy={y} rx={r + 3} ry={(r + 3) * flat} fill={INK} />
      <ellipse cx={x} cy={y} rx={r + 2} ry={(r + 2) * flat} fill={RIM} />
      <ellipse cx={x} cy={y} rx={r} ry={r * flat} fill={INK} />
    </g>
  );
}

/** The same on the film's canvas, `unit` canvas pixels to one of the page. */
export function paintPuckMark(
  ctx: CanvasRenderingContext2D,
  puck: PuckNow<Point>,
  r: number,
  unit: number,
) {
  const [x, y] = puck.at;
  const flat = 0.75;
  const whole = strength(puck.solid);
  ctx.save();
  ctx.lineCap = "round";
  for (const [color, more] of [
    [RIM, 2 * unit],
    [INK, 0],
  ] as const)
    for (const { from, to, width, alpha } of stretches(puck, r)) {
      ctx.globalAlpha = whole * alpha;
      ctx.strokeStyle = color;
      ctx.lineWidth = width + more;
      ctx.beginPath();
      ctx.moveTo(...from);
      ctx.lineTo(...to);
      ctx.stroke();
    }
  ctx.globalAlpha = whole;
  for (const [color, out] of [
    [INK, 3 * unit],
    [RIM, 2 * unit],
    [INK, 0],
  ] as const) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.ellipse(x, y, r + out, (r + out) * flat, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}
