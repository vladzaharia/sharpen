import type { Keyframe, Point, Scene } from "../../../../src/training/motion";
import { isOurs } from "../../../../src/training/scene";
import { clamp } from "../lesson/geometry";

/** The share of the picture that stays film. */
export const REST = 0.17;
/** The one who acts is larger than ours, theirs are smaller. */
const ACTS = 1.4;
const THEIRS = 0.84;

const course = (track: Scene["tracks"][string]): readonly Keyframe[] =>
  typeof track[0] === "number"
    ? [[0, ...(track as Point)]]
    : (track as Keyframe[]);

/** Between two places a skater glides: his speed changes, but he never swings
 * past either place, so he stays on the ice and on his side of a line. */
export function glide(frames: readonly Keyframe[]) {
  const slopes = ([1, 2] as const).map((axis) => {
    const runs = frames
      .slice(1)
      .map(
        (frame, i) =>
          (frame[axis] - (frames[i]?.[axis] ?? 0)) /
          (frame[0] - (frames[i]?.[0] ?? 0)),
      );
    return frames.map((_, i) => {
      const before = runs[i - 1] ?? runs[i] ?? 0;
      const after = runs[i] ?? before;
      return before * after <= 0 ? 0 : (2 * before * after) / (before + after);
    });
  });
  return (time: number): Point => {
    const next = frames.findIndex((frame) => frame[0] >= time);
    const b = frames[next < 0 ? frames.length - 1 : next];
    const a = frames[next - 1];
    if (!b) throw new RangeError("Missing rink position.");
    if (!a) return [b[1], b[2]];
    const span = b[0] - a[0];
    const u = (time - a[0]) / span;
    const ease = u * u * (3 - 2 * u);
    const [x, y] = ([1, 2] as const).map(
      (axis, k) =>
        a[axis] +
        (b[axis] - a[axis]) * ease +
        span *
          ((u - 2 * u * u + u ** 3) * (slopes[k]?.[next - 1] ?? 0) +
            (u ** 3 - u * u) * (slopes[k]?.[next] ?? 0)),
    );
    return [x ?? b[1], y ?? b[2]];
  };
}

/** The puck goes straight from place to place, as a pass does. */
function straight(frames: readonly Keyframe[]) {
  return (time: number): Point => {
    const next = frames.findIndex((frame) => frame[0] >= time);
    const b = frames[next < 0 ? frames.length - 1 : next];
    const a = frames[next - 1];
    if (!b) throw new RangeError("Missing rink position.");
    if (!a) return [b[1], b[2]];
    const u = (time - a[0]) / (b[0] - a[0]);
    return [a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u];
  };
}

export type Role = { id: string; ours: boolean; acts: boolean; scale: number };
export type Play = {
  scene: Scene;
  roles: Role[];
  /** Feet, at a time from 0 to 100. */
  way: Record<string, (time: number) => Point>;
};

export function playOf(scene: Scene): Play {
  return {
    scene,
    roles: Object.keys(scene.tracks)
      .filter((id) => id !== "p")
      .map((id) => {
        const ours = isOurs(id);
        const acts = id === scene.focus;
        return { id, ours, acts, scale: acts ? ACTS : ours ? 1 : THEIRS };
      }),
    way: Object.fromEntries(
      Object.entries(scene.tracks).map(([id, track]) => [
        id,
        (id === "p" ? straight : glide)(course(track)),
      ]),
    ),
  };
}

/** The seconds at which the three steps stand still. */
export function stepTimes(scene: Pick<Scene, "decision" | "duration">) {
  const decision = (scene.decision / 100) * scene.duration;
  return [
    Math.max(0, Math.min(decision * 0.5, decision - 0.5)),
    decision,
    scene.duration,
  ] as const;
}
export function stepAt(
  [, decision, end]: ReturnType<typeof stepTimes>,
  seconds: number,
) {
  return seconds >= end * 0.985 ? 2 : seconds >= decision - 0.03 ? 1 : 0;
}

/** Where the drawing starts when it takes over from the film. The same second
 * before or after the decision. Playing, the reader still sees the read. */
export function takeOver(
  offset: number,
  [, decision, end]: ReturnType<typeof stepTimes>,
  playing: boolean,
) {
  const at = decision + offset;
  const near = at >= 0 && offset < 1.4;
  return playing
    ? clamp(near ? at : decision - 0.8, 0, Math.max(0, decision - 0.8))
    : near
      ? Math.min(at, end)
      : decision;
}

export type Frame = {
  width: number;
  height: number;
  /** The cut, as a slope. */
  tan: number;
  /** A picture so small has no numbers and no cut. */
  small?: boolean;
  /** Its right edge leans as well. */
  leans?: boolean;
  /** No film stays beside it. */
  whole?: boolean;
};
export type Board = ReturnType<typeof boardOf>;

/** The ice in feet, corners of 28. */
export const iceOf = ({ turned }: Pick<Scene, "turned">): Point =>
  turned ? [85, 200] : [200, 85];
const CORNER = 28;
/** The nearest place that is `inside` feet from the boards or more. */
export function onIce([x, y]: Point, [w, h]: Point, inside: number): Point {
  const to: Point = [
    clamp(x, inside, w - inside),
    clamp(y, inside, h - inside),
  ];
  const cx = clamp(to[0], CORNER, w - CORNER);
  const cy = clamp(to[1], CORNER, h - CORNER);
  const far = Math.hypot(to[0] - cx, to[1] - cy);
  const most = CORNER - inside;
  if (to[0] === cx || to[1] === cy || far <= most) return to;
  return [cx + ((to[0] - cx) / far) * most, cy + ((to[1] - cy) / far) * most];
}
/** How far a place is from the boards. Behind them it is less than nothing. */
export function toBoards([x, y]: Point, [w, h]: Point) {
  const dx = Math.abs(x - w / 2) - (w / 2 - CORNER);
  const dy = Math.abs(y - h / 2) - (h / 2 - CORNER);
  return (
    CORNER -
    Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) -
    Math.min(Math.max(dx, dy), 0)
  );
}

/** Everybody's whole way fits between the two cuts and beside the film. */
export function boardOf(play: Play, frame: Frame) {
  const { width, height, small = false } = frame;
  const tan = small ? 0 : frame.tan;
  const rise = width * tan;
  const left = small ? 0 : frame.whole ? 14 : width * REST + 14;
  const right = frame.leans ? height * tan : 0;
  const [least, most] = small ? [13, 22] : [frame.whole ? 30 : 34, 120];
  const large = clamp(
    Math.min(height * (small ? 0.34 : 0.2), width * 0.17),
    least,
    most,
  );
  const points = Object.values(play.way).flatMap((way) =>
    Array.from({ length: 21 }, (_, i) => way(i * 5)),
  );
  const xs = points.map(([x]) => x);
  const ys = points.map(([x, y]) => y + tan * x);
  const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
  const [y0, y1] = [Math.min(...ys), Math.max(...ys)];
  const roomOf = (man: number) => man * (small ? 1 : frame.whole ? 1.1 : 1.24);
  const feetFor = (man: number) =>
    Math.min(
      (width - left - right - roomOf(man)) / (x1 - x0),
      (height - rise - roomOf(man)) / (y1 - y0),
      height / 26,
    );
  // On much ice the sweaters are smaller, so a crowd still has room on it.
  const size = small ? large : clamp(feetFor(large) * 21, least, large);
  const feet = feetFor(size);
  const ice = iceOf(play.scene);
  const centered = left + (width - left - right) / 2 - ((x0 + x1) / 2) * feet;
  // The ice reaches both ends of a whole picture, as far as everybody fits.
  const x = frame.whole
    ? Math.max(
        left + roomOf(size) / 2 - x0 * feet,
        clamp(centered, Math.min(-5, width + 5 - ice[0] * feet), -5),
      )
    : centered;
  const middle = rise + (height - rise) / 2 - tan * x - ((y0 + y1) / 2) * feet;
  const slack = (height - rise - roomOf(size) - (y1 - y0) * feet) / 2;
  // The rink begins under the cut: its board goes up out of sight as far as
  // everybody still fits, and the ice reaches there over what is left. Under a
  // small one there is no head, so its board stays.
  const over = middle + 5;
  const under = height - (middle + ice[1] * feet) + 5;
  const y =
    middle +
    (over > 0 && (!small || (over < rise + 5 && over <= slack))
      ? -Math.max(0, Math.min(over, slack, small ? over : 5 - under))
      : under > 0 && under < rise + 5 && under <= slack
        ? under
        : 0);
  const more = small ? 0 : Math.max(0, y + 5);
  // A rink smaller than the picture has no board below either.
  const less =
    small || ice[1] * feet >= height
      ? 0
      : Math.max(0, height + 5 - y - ice[1] * feet);
  const place = ([a, b]: Point): Point => [x + a * feet, y + b * feet];
  const radius = (role: Role) => (size * role.scale) / 2;

  /** Two sweaters on one spot stand side by side, and the one who acts stays
   * where he is. */
  function apart(at: Point[]) {
    // Nobody is pushed over the boards. Who stands on them stays there.
    const inside = at.map((spot, i) =>
      Math.min(
        toBoards([(spot[0] - x) / feet, (spot[1] - y) / feet], ice),
        ((play.roles[i]?.scale ?? 1) * size * 0.42) / feet,
      ),
    );
    for (let round = 0; round < 12; round++) {
      let moved = false;
      for (const [i, a] of play.roles.entries())
        for (const [j, b] of play.roles.entries()) {
          const p = at[i];
          const q = at[j];
          if (j <= i || !p || !q) continue;
          const need = (radius(a) + radius(b)) * 0.98;
          const [dx, dy] = [q[0] - p[0], q[1] - p[1]];
          const far = Math.hypot(dx, dy);
          if (far >= need - 0.5) continue;
          const [ux, uy] =
            far > 0.5 ? [dx / far, dy / far] : [Math.cos(j), Math.sin(j)];
          const push = need - far;
          const share = a.acts ? 0 : b.acts ? 1 : 0.5;
          p[0] -= ux * push * share;
          p[1] -= uy * push * share;
          q[0] += ux * push * (1 - share);
          q[1] += uy * push * (1 - share);
          moved = true;
        }
      for (const [i, role] of play.roles.entries()) {
        const p = at[i];
        if (!p || role.acts) continue;
        const r = radius(role) * 0.8;
        p[0] = clamp(p[0], left + r, width - right - r);
        p[1] = clamp(p[1], rise - tan * p[0] + r, height - tan * p[0] - r);
        const spot: Point = [(p[0] - x) / feet, (p[1] - y) / feet];
        [p[0], p[1]] = place(onIce(spot, ice, inside[i] ?? 0));
      }
      if (!moved) break;
    }
    return at;
  }

  /** On a stick the puck lies beside the sweater, never on its number. Above
   * it, it keeps clear of the collar: there it would look like a head. */
  function beside(spot: Point, men: Point[]): Point {
    let [px, py] = spot;
    for (const [i, role] of play.roles.entries()) {
      const man = men[i];
      if (!man) continue;
      const side = size * (role.acts ? 0.76 : role.ours ? 0.62 : 0.54);
      const clear = (up: number) => side * (1 + 0.6 * Math.min(0, up) ** 2);
      const d = Math.hypot(px - man[0], py - man[1]);
      const [ux, uy] =
        d > 0.5 ? [(px - man[0]) / d, (py - man[1]) / d] : [0, 1];
      if (d >= clear(uy)) continue;
      const near = Math.min(1, d / (side * 0.5));
      const [vx, vy] = [ux * near, uy * near + 1 - near];
      const long = Math.hypot(vx, vy) || 1;
      const far = clear(vy / long);
      px = man[0] + (vx / long) * far;
      py = man[1] + (vy / long) * far;
    }
    [px, py] = place(onIce([(px - x) / feet, (py - y) / feet], ice, 0.5));
    // Under the boards there is no room above, so it goes past the shoulder.
    for (const [i, role] of play.roles.entries()) {
      const [mx, my] = men[i] ?? [0, 0];
      const man = size * role.scale;
      const up = (my - py) / man;
      if (Math.abs(px - mx) < man * 0.42 && up > 0.3 && up < 0.72)
        px = mx + man * (px < mx ? -0.42 : 0.42);
    }
    return [px, py];
  }

  /** Every sweater, in the order of the roles, and the puck. */
  function at(time: number) {
    const men = play.roles.map((role) => {
      const way = play.way[role.id];
      return place(way ? way(time) : [0, 0]);
    });
    apart(men);
    const puck = play.way.p;
    return { men, puck: puck && beside(place(puck(time)), men) };
  }

  return {
    play,
    frame,
    size,
    feet,
    ice,
    /** How far the ice is drawn on above and below its own boards. */
    more,
    less,
    place,
    at,
    /** The way of the puck as it is drawn, so its trail ends in it. */
    trail(from: number, to: number): Point[] {
      return Array.from({ length: 21 }, (_, i) => {
        return at(from + ((to - from) * i) / 20).puck ?? [];
      }).filter((spot): spot is Point => spot.length === 2);
    },
    /** The way of one role between two times. */
    run(id: string, from: number, to: number): Point[] {
      const way = play.way[id];
      if (!way) return [];
      const count = Math.max(2, Math.round((to - from) / 1.2));
      return Array.from({ length: count + 1 }, (_, i) =>
        place(way(from + ((to - from) * i) / count)),
      );
    },
  };
}

export const lengthOf = (points: Point[]) =>
  points.reduce((sum, [x, y], i) => {
    const before = points[i - 1];
    return before ? sum + Math.hypot(x - before[0], y - before[1]) : 0;
  }, 0);

const pair = (x: number, y: number) => `${x.toFixed(1)} ${y.toFixed(1)}`;
export const lineOf = (points: Point[]) =>
  points.length ? `M${points.map(([x, y]) => pair(x, y)).join("L")}` : "";

/** The head of the route, along the way it ends. */
export function headOf(points: Point[], radius: number) {
  const end = points.at(-1);
  const from = points.findLast(
    ([x, y]) => end && Math.hypot(end[0] - x, end[1] - y) >= radius * 0.8,
  );
  if (!end || !from) return "";
  const angle = Math.atan2(end[1] - from[1], end[0] - from[0]);
  const corner = (turn: number) =>
    pair(
      end[0] + Math.cos(angle + turn) * radius,
      end[1] + Math.sin(angle + turn) * radius,
    );
  return `M${corner(0)}L${corner(2.2)}L${corner(-2.2)}Z`;
}
