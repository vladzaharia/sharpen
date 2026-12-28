// Moving a player, measuring from where he now stands, and the fingers on the
// ice. All of it stays in the page: nothing is asked for, kept or written down.

import type { Kind, XY } from "../../../../../src/team/coaching/record/form";
import { countsAs } from "../../../../../src/team/coaching/record/judge";
import type { Cuts } from "./place";
import type { Skater } from "./seen";
import type { Moved } from "./view";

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
    blocker?: number;
  }[];
};

/** Where the piece of a path starts that is drawn at `now`, in tenths. The same
 * path is somebody else after a cut. -1: no cut before it. */
export function pieceOf(cuts: Cuts | undefined, id: number, now: number) {
  let piece = -1;
  for (const [path, from] of cuts ?? [])
    if (path === id && from <= Math.round(now * 10))
      piece = Math.max(piece, from);
  return piece;
}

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

/** One authorized snapshot, shared by the ice, the panel and the words.
 * The ice and goals here use the top-down picture's coordinates. */
export function eligible(one: Skater) {
  return (
    !!one.look.side &&
    one.known !== "hollow" &&
    playing(countsAs(one.look.kind, one.look.kindSure))
  );
}
export function around(
  skaters: readonly Skater[],
  source: Skater,
  goals: readonly XY[],
): Around {
  const {
    id,
    look: { side },
  } = source;
  const place: XY = [source.x, source.y];
  const others = skaters.flatMap((one) => {
    if (one.id === id) return [];
    const kind = countsAs(one.look.kind, one.look.kindSure);
    if (!playing(kind) && kind !== "unknown") return [];
    return [
      {
        id: one.id,
        at: [one.x, one.y] as XY,
        kind,
        side: one.look.side,
        off: one.off ?? 0,
        seen: one.known !== "hollow",
      },
    ];
  });
  const theirs = others.filter(
    (one) => playing(one.kind) && one.side && one.side !== side,
  );
  const lanes = others
    .filter(
      (mate) =>
        eligible(source) &&
        mate.side === side &&
        playing(mate.kind) &&
        far(place, mate.at) > 1e-6,
    )
    .map((mate) => {
      const from = (p: XY) => far(p, onto(p, place, mate.at));
      const block = theirs
        .filter((one) => one.seen && from(one.at) <= reach)
        .map((one) => ({ id: one.id, at: onto(one.at, place, mate.at) }))
        .sort((a, b) => far(place, a.at) - far(place, b.at) || a.id - b.id)[0];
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
        ...(block && { block: block.at, blocker: block.id }),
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
