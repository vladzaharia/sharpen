// Moving a player, measuring from where he now stands, and the fingers on the
// ice. All of it stays in the page: nothing is asked for, kept or written down.
import type {
  Kind,
  Side,
  XY,
} from "../../../../../src/team/coaching/record/form";
import type { GameRecord } from "../../../../../src/team/coaching/record/judge";
import type { Look, Moved } from "./view";

/** Feet from a passing line within which an opponent closes it. */
const reach = 4;

export type Around = {
  net: number;
  near: { id: number; feet: number }[];
  /** `block`: where on the line the opponent who closes it stands nearest. */
  lanes: { to: number; feet: number; open: boolean; block?: XY }[];
};

export const playing = (kind: Kind) => kind === "skater" || kind === "goalie";

const far = (a: XY, b: XY) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** The point of the line from `a` to `b` nearest to `p`. */
function onto(p: XY, a: XY, b: XY): XY {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const long = dx * dx + dy * dy;
  const t = long
    ? Math.min(1, Math.max(0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / long))
    : 0;
  return [a[0] + dx * t, a[1] + dy * t];
}

/** What is around player `id` if he stood at `place`. Places are the record's,
 * in feet. The others moved are taken where they were put. */
export function around(
  record: GameRecord,
  at: number,
  id: number,
  place: XY,
  moved: Moved[],
  look: (id: number, at: number) => Look,
  goals: readonly XY[],
): Around {
  const put = new Map(moved.map((one) => [one.id, one.at]));
  const others: { id: number; at: XY; side: Side }[] = [];
  for (const other of new Set([...record.present(at).ids, ...put.keys()])) {
    if (other === id) continue;
    const spot = record.show(other, at);
    const where = put.get(other) ?? (spot ? ([spot.x, spot.y] as XY) : null);
    const { kind, side } = look(other, at);
    if (where && playing(kind)) others.push({ id: other, at: where, side });
  }
  const side = look(id, at).side;
  const lanes = others
    .filter((mate) => side && mate.side === side)
    .map((mate) => {
      const block = others
        .filter((one) => one.side && one.side !== side)
        .map((one) => ({ off: one.at, on: onto(one.at, place, mate.at) }))
        .filter((one) => far(one.off, one.on) <= reach)
        .sort((a, b) => far(place, a.on) - far(place, b.on))[0]?.on;
      return {
        to: mate.id,
        feet: Math.round(far(place, mate.at)),
        open: !block,
        ...(block && { block }),
      };
    });
  return {
    net: Math.round(Math.min(...goals.map((goal) => far(place, goal)))),
    near: others
      .map((one) => ({ id: one.id, feet: far(place, one.at) }))
      .sort((a, b) => a.feet - b.feet)
      .slice(0, 3)
      .map((one) => ({ id: one.id, feet: Math.round(one.feet) })),
    lanes,
  };
}

/** The list of moved players after one move; the last moved is last. Nothing
 * given: everybody is back. */
export function moves(list: Moved[], one?: Moved): Moved[] {
  return one ? [...list.filter((other) => other.id !== one.id), one] : [];
}

/** An arrow key as feet on the drawing (x to the right, y down). */
export function step(key: string, shift: boolean): XY | undefined {
  const feet = shift ? 5 : 1;
  const way: Record<string, XY> = {
    ArrowLeft: [-feet, 0],
    ArrowRight: [feet, 0],
    ArrowUp: [0, -feet],
    ArrowDown: [0, feet],
  };
  return way[key];
}

export type Fingers = {
  /** A player is being dragged: by this much since he was taken. */
  drag(id: number, dx: number, dy: number): void;
  /** The ice is slid by this much since the last call. */
  pan(dx: number, dy: number): void;
  zoom(factor: number): void;
  /** A tap, in the stage's pixels. `id`: it was on a player's button. */
  tap(x: number, y: number, id?: number): void;
};

type Finger = { x: number; y: number; fromX: number; fromY: number };

/** Pointers to what they mean. One finger slides or drags a player, two zoom,
 * a touch that does not travel is a tap. */
export function fingers(to: Fingers) {
  const down = new Map<number, Finger>();
  let grab: number | undefined;
  let travelled = false;
  const spread = () => {
    const [a, b] = [...down.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  };
  return {
    down(pointer: number, x: number, y: number, id?: number) {
      if (!down.size) {
        grab = id;
        travelled = false;
      } else travelled = true;
      down.set(pointer, { x, y, fromX: x, fromY: y });
    },
    move(pointer: number, x: number, y: number) {
      const finger = down.get(pointer);
      if (!finger) return;
      const before = spread();
      const [dx, dy] = [x - finger.x, y - finger.y];
      finger.x = x;
      finger.y = y;
      if (down.size > 1) {
        const after = spread();
        if (before && after) to.zoom(after / before);
        return to.pan(dx / 2, dy / 2);
      }
      const whole = [x - finger.fromX, y - finger.fromY] as const;
      if (!travelled && Math.hypot(...whole) < 6) return;
      const started = !travelled;
      travelled = true;
      if (grab !== undefined) return to.drag(grab, ...whole);
      to.pan(started ? whole[0] : dx, started ? whole[1] : dy);
    },
    up(pointer: number) {
      const finger = down.get(pointer);
      if (!down.delete(pointer) || !finger) return;
      if (!down.size && !travelled) to.tap(finger.x, finger.y, grab);
    },
    /** The browser took the finger, to scroll the page. */
    cancel(pointer: number) {
      down.delete(pointer);
    },
  };
}
