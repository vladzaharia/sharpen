// The numbers of a drawing on the ice: where its shapes lie in a picture, and how
// they are painted. No page in here. A place is in feet of the ice from a corner,
// as the game's record and the server keep it, y going up the sheet seen from above.
import type {
  Drawing,
  Point,
  Shape,
} from "../../../../src/team/coaching/clip-drawing";
import type { Camera, Mark } from "./lens";
import { across, down } from "./picture";

export type Sheet = { length: number; width: number };
export type Kind = Shape["kind"];

/** The shortest line or arrow and the smallest and widest circle, in feet. */
const LEAST = 3;
const LEAST_R = 1.5;
const MOST_R = 47.5;
/** How far off the sheet the server still keeps a place of a long or wide one. */
const MOST_LENGTH = 205;
const MOST_WIDTH = 90;

const clamp = (n: number, low: number, high: number) =>
  Math.min(high, Math.max(low, n));
const tenth = (n: number) => Math.round(n * 10) / 10 + 0;
const far = (a: Point, b: Point) => Math.hypot(b[0] - a[0], b[1] - a[1]);

/** A place on the ice, never past the boards. */
export const inBoards = ([x, y]: Point, rink: Sheet): Point => [
  tenth(clamp(x, 0, Math.min(rink.length, MOST_LENGTH))),
  tenth(clamp(y, 0, Math.min(rink.width, MOST_WIDTH))),
];

/** Two places make a shape. Too short to have been meant is none. A circle goes
 * from its middle outwards. */
export function made(
  kind: Kind,
  a: Point,
  b: Point,
  rink: Sheet,
): Shape | null {
  const from = inBoards(a, rink);
  const to = inBoards(b, rink);
  const long = far(from, to);
  if (kind === "circle")
    return long < LEAST_R
      ? null
      : { kind, at: from, r: tenth(Math.min(long, MOST_R)) };
  return long < LEAST ? null : { kind, from, to };
}

/** What is sent: the second of the film, to a tenth, and the shapes. */
export const drawingOf = (at: number, shapes: Shape[]): Drawing => ({
  at: tenth(at),
  on: "ice",
  shapes,
});

/** A picture of the ice, in CSS pixels. */
export type IceView = {
  width: number;
  height: number;
  /** Nothing for a place the picture cannot show, as behind the camera. */
  project(place: Point): Point | null;
  /** The place on the ice under a finger, held inside the boards. */
  ice(x: number, y: number): Point | null;
};

/** The whole rink from above: `cx`, `cy` are the feet in the middle of the box. */
export function fromAbove(
  {
    cx,
    cy,
    scale,
    width,
    height,
  }: {
    cx: number;
    cy: number;
    scale: number;
    width: number;
    height: number;
  },
  rink: Sheet,
): IceView {
  return {
    width,
    height,
    project: ([x, y]) => [
      width / 2 + (x - cx) * scale,
      height / 2 - (y - cy) * scale,
    ],
    ice: (x, y) =>
      inBoards(
        [cx + (x - width / 2) / scale, cy - (y - height / 2) / scale],
        rink,
      ),
  };
}

/** Any picture of the ice that says where a place of it lies. */
export function iceView(
  project: IceView["project"],
  width: number,
  height: number,
  rink: Sheet,
): IceView {
  // There is no way back in one step: start from the nearest of a few places,
  // then close in on the one that falls under the finger.
  let starts: [Point, Point][] | undefined;
  function spread() {
    const all: [Point, Point][] = [];
    for (let x = 0; x <= rink.length; x += 10)
      for (let y = 0; y <= rink.width; y += 8.5) {
        const p = project([x, y]);
        if (p) all.push([[x, y], p]);
      }
    return all;
  }
  function solve(goal: Point): Point | null {
    starts ??= spread();
    const nearest = starts.reduce<[Point, Point] | undefined>(
      (best, one) =>
        !best || far(one[1], goal) < far(best[1], goal) ? one : best,
      undefined,
    );
    if (!nearest) return null;
    let [place, at] = nearest;
    for (let i = 0; i < 24 && far(at, goal) > 0.05; i++) {
      const [x, y] = place;
      const east = project([x + 0.1, y]);
      const north = project([x, y + 0.1]);
      if (!east || !north) return null;
      const a = (east[0] - at[0]) * 10;
      const b = (north[0] - at[0]) * 10;
      const c = (east[1] - at[1]) * 10;
      const d = (north[1] - at[1]) * 10;
      const det = a * d - b * c;
      if (Math.abs(det) < 1e-9) return null;
      const dx = (d * (goal[0] - at[0]) - b * (goal[1] - at[1])) / det;
      const dy = (a * (goal[1] - at[1]) - c * (goal[0] - at[0])) / det;
      // A shorter step where the whole one overshoots.
      let step = 1;
      let next: Point = [x + dx, y + dy];
      let shown = project(next);
      while (step > 0.05 && (!shown || far(shown, goal) >= far(at, goal))) {
        step /= 2;
        next = [x + dx * step, y + dy * step];
        shown = project(next);
      }
      if (!shown || far(shown, goal) >= far(at, goal)) break;
      place = next;
      at = shown;
    }
    return far(at, goal) < 0.5 ? place : null;
  }
  return {
    width,
    height,
    project,
    ice(x, y) {
      // Above the ice there is none: the nearest place below the finger.
      for (let below = y; below <= height; below += 3) {
        const place = solve([x, below]);
        if (place) return inBoards(place, rink);
      }
      return null;
    },
  };
}

/** The film: `film` is the frame's camera, from the ice to the panorama, and
 * `view` how that picture is framed now, or nothing where it is shown whole. */
export const onFilm = (
  film: (place: Point) => Mark | null,
  view: Camera | null,
  width: number,
  height: number,
  rink: Sheet,
): IceView =>
  iceView(
    (place) => {
      const mark = film(place);
      if (!mark) return null;
      const p = view
        ? view.project(mark.x, mark.y)
        : [(mark.x + 0.5) / across, (mark.y + 0.5) / down];
      return p && [(p[0] as number) * width, (p[1] as number) * height];
    },
    width,
    height,
    rink,
  );

/** Feet of the ice under one pixel, at a place, in a direction. */
function fine(view: IceView, [x, y]: Point, [nx, ny]: Point) {
  const a = view.project([x - nx / 2, y - ny / 2]);
  const b = view.project([x + nx / 2, y + ny / 2]);
  return a && b ? 1 / Math.max(0.6, far(a, b)) : 0.05;
}

const LOOK = {
  half: 0.42,
  pixels: 2,
  head: 4.4,
  headPixels: 15,
  wing: 2,
  wingPixels: 8,
};

/** A shape's outline in feet, `part` of it drawn. A width is never thinner on the
 * screen than a line that can be seen. */
export function outline(shape: Shape, view: IceView, part = 1): Point[] {
  const wide = (p: Point, n: Point, feet: number, pixels: number) =>
    clamp(fine(view, p, n) * pixels, feet, feet * 4);
  if (shape.kind === "circle") {
    const turns = 72;
    const drawn = Math.max(2, Math.round(turns * part));
    const [cx, cy] = shape.at;
    const edge = (side: 1 | -1) =>
      Array.from({ length: drawn + 1 }, (_, i): Point => {
        const a = Math.PI / 2 - (i / turns) * Math.PI * 2;
        const [ux, uy] = [Math.cos(a), Math.sin(a)];
        const on: Point = [cx + ux * shape.r, cy + uy * shape.r];
        const r = shape.r + side * wide(on, [ux, uy], LOOK.half, LOOK.pixels);
        return [cx + ux * r, cy + uy * r];
      });
    return [...edge(1), ...edge(-1).reverse()];
  }
  const { from, to, kind } = shape;
  const whole = far(from, to);
  const long = whole * part;
  if (long < 0.2) return [];
  const u: Point = [(to[0] - from[0]) / whole, (to[1] - from[1]) / whole];
  const n: Point = [-u[1], u[0]];
  const at = (d: number, r = 0): Point => [
    from[0] + u[0] * d + n[0] * r,
    from[1] + u[1] * d + n[1] * r,
  ];
  const tip = at(long);
  const arrow = kind === "arrow";
  const head = arrow
    ? Math.min(wide(tip, u, LOOK.head, LOOK.headPixels), long * 0.6)
    : 0;
  const shaft = long - head * 0.86;
  const steps = Math.max(1, Math.ceil(shaft / 2));
  const half = Array.from({ length: steps + 1 }, (_, i) => {
    const d = (i / steps) * shaft;
    return { d, r: wide(at(d), n, LOOK.half, LOOK.pixels) };
  });
  const wing = arrow
    ? Math.max(
        (half.at(-1)?.r ?? LOOK.half) * 1.8,
        Math.min(wide(tip, n, LOOK.wing, LOOK.wingPixels), long * 0.4),
      )
    : 0;
  return [
    ...half.map(({ d, r }) => at(d, r)),
    ...(arrow ? [at(long - head, wing), tip, at(long - head, -wing)] : []),
    ...half.reverse().map(({ d, r }) => at(d, -r)),
  ];
}

type Box = { x: number; y: number; width: number; height: number };

/** The corner at the foot of the picture that a drawing leaves free for a flag:
 * the right one, unless a shape reaches further under it than at the left. */
export function freeFoot(
  shapes: Shape[],
  view: IceView,
  { left, right }: { left: Box; right: Box },
): "left" | "right" {
  const under = { left: 0, right: 0 };
  for (const shape of shapes) {
    const on = outline(shape, view).flatMap((p) => {
      const at = view.project(p);
      return at ? [at] : [];
    });
    if (!on.length) continue;
    const [xs, ys] = [on.map(([x]) => x), on.map(([, y]) => y)];
    const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
    const [y0, y1] = [Math.min(...ys), Math.max(...ys)];
    for (const [foot, box] of [
      ["left", left],
      ["right", right],
    ] as const)
      under[foot] +=
        Math.max(0, Math.min(x1, box.x + box.width) - Math.max(x0, box.x)) *
        Math.max(0, Math.min(y1, box.y + box.height) - Math.max(y0, box.y));
  }
  return under.right > under.left ? "left" : "right";
}

/** The same on a rink that stands whole in the picture, where the flag lies over
 * a corner of it. */
export function footOnRink(shapes: Shape[], { length, width }: Sheet) {
  const view = fromAbove(
    { cx: length / 2, cy: width / 2, scale: 1, width: length, height: width },
    { length, width },
  );
  const flag = { y: width / 2, width: length * 0.45, height: width / 2 };
  return freeFoot(shapes, view, {
    left: { ...flag, x: 0 },
    right: { ...flag, x: length - flag.width },
  });
}

/** Each shape with its dark edge, the newest on top. What the picture cannot
 * show is cut from a shape, and the rest of it stays. */
export function paintDrawing(
  ctx: CanvasRenderingContext2D,
  shapes: Shape[],
  view: IceView,
  ink: { mark: string; edge: string },
  drawn: (index: number) => number = () => 1,
) {
  ctx.save();
  ctx.lineJoin = "round";
  ctx.lineWidth = 3.6;
  ctx.strokeStyle = ink.edge;
  ctx.fillStyle = ink.mark;
  shapes.forEach((shape, i) => {
    const part = clamp(drawn(i), 0, 1);
    if (!part) return;
    const seen = outline(shape, view, part).flatMap((p) => {
      const q = view.project(p);
      return q ? [q] : [];
    });
    if (seen.length < 3) return;
    ctx.beginPath();
    seen.forEach(([x, y], n) => {
      if (n) ctx.lineTo(x, y);
      else ctx.moveTo(x, y);
    });
    ctx.closePath();
    ctx.stroke();
    ctx.fill();
  });
  ctx.restore();
}
