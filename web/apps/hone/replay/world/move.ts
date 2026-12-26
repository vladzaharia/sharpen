// Moving a player, measuring from where he now stands, and the fingers on the
// ice. All of it stays in the page: nothing is asked for, kept or written down.

import type { Kind, XY } from "../../../../../src/team/coaching/record/form";
import type { GameRecord } from "../../../../../src/team/coaching/record/judge";
import { countsAs } from "../../../../../src/team/coaching/record/judge";
import type { Look, Moved } from "./view";

/** Feet from a passing line within which an opponent closes it. */
const reach = 4;

export type Around = {
  net: number;
  /** Seen players only: what was not seen is not measured. */
  near: { id: number; feet: number }[];
  /** `open: null`: not known, so not drawn; `feet: null`: he was not seen.
   * `block`: where on the line the opponent who closes it stands nearest. */
  lanes: {
    to: number;
    feet: number | null;
    open: boolean | null;
    block?: XY;
  }[];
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
 * in feet. The others moved are taken where they were put. A passing line is
 * judged as `lanes()` in video/vision/record/room.py judges it. */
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
  // Only who is on the record at this moment, moved or not.
  const others = record.present(at).ids.flatMap((other) => {
    const spot = other === id ? null : record.show(other, at);
    if (!spot) return [];
    const { kind: seenAs, kindSure, side } = look(other, at);
    const kind = countsAs(seenAs, kindSure);
    if (!playing(kind) && kind !== "unknown") return [];
    const where = put.get(other) ?? ([spot.x, spot.y] as XY);
    const seen = spot.as !== "hollow";
    return [{ id: other, at: where, side, kind, seen, off: spot.off }];
  });
  const side = look(id, at).side;
  const theirs = others.filter(
    (one) => playing(one.kind) && one.side && one.side !== side,
  );
  const lanes = others
    .filter((mate) => side && mate.side === side && playing(mate.kind))
    .map((mate) => {
      const from = (p: XY) => far(p, onto(p, place, mate.at));
      const block = theirs
        .filter((one) => one.seen && from(one.at) <= reach)
        .map((one) => onto(one.at, place, mate.at))
        .sort((a, b) => far(place, a) - far(place, b))[0];
      // Somebody who may be an opponent, and may be on the line.
      const doubt =
        !mate.seen ||
        !theirs.some((one) => one.seen) ||
        others.some(
          (one) =>
            one !== mate &&
            one.side !== side &&
            (!one.seen || !one.side || one.kind === "unknown") &&
            from(one.at) <= reach + one.off,
        );
      return {
        to: mate.id,
        feet: mate.seen ? Math.round(far(place, mate.at)) : null,
        open: block ? false : doubt ? null : true,
        ...(block && { block }),
      };
    });
  return {
    net: Math.round(Math.min(...goals.map((goal) => far(place, goal)))),
    near: others
      .filter((one) => one.seen && playing(one.kind))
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
