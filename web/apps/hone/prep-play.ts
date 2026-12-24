import { type Metric, topics } from "../../../src/team/coaching/topics";
import { motion, type Point, type Scene } from "../../../src/training/motion";
import {
  at,
  layout,
  leadOf,
  type Route,
  round,
  trace,
  validScene,
} from "./lesson/geometry";

/** The lines of a whole sheet in feet, so that any part of it runs on past the
 * picture to the edge of the page. */
const ring = (x: number, y: number, r: number) =>
  `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`;
const boards =
  "M28 0H172A28 28 0 0 1 200 28V57A28 28 0 0 1 172 85H28A28 28 0 0 1 0 57V28A28 28 0 0 1 28 0Z";
const ends = [31, 169];
const sides = [20.5, 64.5];
export const SHEET = {
  boards,
  /** Beside and below the boards. Above them the page goes on. */
  out: `M-600 0H800V700H-600Z${boards}`,
  lines: [
    "M11 5.2V79.8M189 5.2V79.8M75 0V85M100 0V85M125 0V85",
    ring(100, 42.5, 15),
    ...ends.flatMap((x) => sides.map((y) => ring(x, y, 15))),
  ].join(""),
  dots: [...ends, 80, 120]
    .flatMap((x) => sides.map((y) => `M${x} ${y}h0`))
    .join(""),
  crease:
    "M11 38.5H15.5Q17.2 39.8 17.2 42.5T15.5 46.5H11ZM189 38.5H184.5Q182.8 39.8 182.8 42.5T184.5 46.5H189Z",
  nets: "M11 39.5L7.4 40.3V44.7L11 45.5M189 39.5L192.6 40.3V44.7L189 45.5",
};

const d = (points?: string) => points && `M${points.split(" ").join("L")}`;
const LAST = 100;

type Stands = {
  id: string;
  at: Point;
  lead: boolean;
  rival: boolean;
  /** The way here, for those the call is not for. */
  trail?: string;
};
export type Play = {
  view: [number, number, number, number];
  /** How wide a sweater is, in feet. */
  size: number;
  /** The one the call is for comes last and lies on top. */
  skaters: Stands[];
  way?: string;
  tip?: string;
  puck?: Point;
  pass?: string;
};

/** The moment a call is made, seen as close as everyone in it allows. */
export function play(key: Metric): Play | undefined {
  const scene = motion[topics[key].scheme]?.show;
  return scene && validScene(scene) ? drawn(scene) : undefined;
}

export function drawn(scene: Scene): Play {
  const stage = layout(scene, false);
  // A play along the far boards is seen from the other bench, so that the near
  // boards lie at the foot of the page. A half turn keeps left and right.
  const [, y, , high] = scene.view;
  const turned = y + high / 2 < 42.5;
  const seat = (frames: Route): Route =>
    turned ? frames.map(([t, a, b]) => [t, 200 - a, 85 - b] as const) : frames;
  const skaters = stage.skaters.map(({ id, frames }) => ({
    id,
    frames: seat(frames),
  }));
  const puck = stage.puck && seat(stage.puck);
  const { decision } = scene;
  const lead = leadOf(scene);
  const own = skaters.find(({ id }) => id === lead)?.frames;
  const spots = skaters.map(({ frames }) => at(frames, decision));
  const seen: Point[] = [
    ...spots,
    ...(own ? steps(own, decision) : []),
    ...(puck ? [at(puck, decision)] : []),
  ];
  const xs = seen.map(([a]) => a);
  const ys = seen.map(([, b]) => b);
  const [left, top] = [Math.min(...xs), Math.min(...ys)];
  const [w, h] = [Math.max(...xs) - left, Math.max(...ys) - top];
  const size = Math.min(12, Math.max(6.5, Math.hypot(w, h) * 0.17));
  const pad = size * 0.85;
  const way = own && trace(own, decision, LAST, size * 0.9);
  const run = own && way ? steps(own, decision) : undefined;
  return {
    view: [left - pad, top - pad, w + 2 * pad, h + 2 * pad].map(round) as [
      number,
      number,
      number,
      number,
    ],
    size,
    skaters: skaters
      .map(({ id, frames }) => ({
        id,
        at: at(frames, decision),
        lead: id === lead,
        rival: id.startsWith("-"),
        ...(id !== lead && {
          trail: d(trace(frames, Math.max(0, decision - 30), decision, 3)),
        }),
      }))
      .sort((a, b) => Number(a.lead) - Number(b.lead)),
    ...(way && { way: d(way) }),
    ...(run && { tip: head(run, size) }),
    ...(puck && {
      puck: at(puck, decision),
      pass: d(trace(puck, decision, LAST, size * 0.9)),
    }),
  };
}

function steps(frames: Route, from: number): Point[] {
  const points: Point[] = [];
  for (let time = from; time <= LAST; time += 3) points.push(at(frames, time));
  points.push(at(frames, LAST));
  return points;
}

/** The point of an arrow, turned as its last stretch runs. */
function head(points: Point[], size: number) {
  const end = points.at(-1);
  if (!end) return;
  const [x, y] = end;
  const from =
    points.findLast(([a, b]) => Math.hypot(x - a, y - b) > size * 0.4) ??
    points[0];
  if (!from) return;
  const turn = Math.atan2(y - from[1], x - from[0]);
  const corner = (angle: number, far: number) =>
    `${round(x + Math.cos(turn + angle) * far)} ${round(y + Math.sin(turn + angle) * far)}`;
  return `M${corner(0, size * 0.45)}L${corner(2.3, size * 0.42)}L${corner(-2.3, size * 0.42)}Z`;
}
