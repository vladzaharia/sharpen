// Where the ice lies in the picture on screen, whichever that is: the film with
// every picture it paints, the rink from above with every one it draws.
import type { Point } from "../../../../src/team/coaching/clip-drawing";
import { fromAbove, type IceView, iceView, type Sheet } from "./drawing";
import type { FilmPause } from "./surface";

/** How the rink from above lies in its box. */
export type Overhead = {
  cx: number;
  cy: number;
  scale: number;
  width: number;
  height: number;
  rink: Sheet;
};

type Look = {
  kind: "film" | "above";
  view: IceView;
  /** The picture in the box everything is measured from. */
  x: number;
  y: number;
};

/** Longer than this without a move, in milliseconds, and the picture stands. */
const STANDS = 120;

export function makeEye() {
  let look: Look | undefined;
  let rink: Sheet = { length: 200, width: 85 };
  let box: HTMLElement | null = null;
  let source: (() => HTMLElement | null) | undefined;
  let was = "";
  let moved = 0;
  let waiting = false;
  let copy: HTMLCanvasElement | undefined;
  const heard = new Set<() => void>();

  function put(next: Look | undefined) {
    look = next;
    waiting = false;
    const at = next
      ? [
          [20, 20],
          [100, 42],
          [180, 65],
        ]
          .map((p) =>
            next.view.project(p as Point)?.map((n) => Math.round(n * 2)),
          )
          .join()
      : "";
    if (at !== was) moved = performance.now();
    was = at;
    for (const tell of heard) tell();
  }
  /** The film as it was just painted; its own canvas holds it only now. */
  function keep(over: DOMRect) {
    const [film, marks] = source?.()?.querySelectorAll("canvas") ?? [];
    if (!film?.width || !marks) return;
    copy ??= document.createElement("canvas");
    const dense = Math.min(2, devicePixelRatio || 1);
    const [w, h] = [
      Math.round(over.width * dense),
      Math.round(over.height * dense),
    ];
    if (copy.width !== w || copy.height !== h) {
      copy.width = w;
      copy.height = h;
    }
    const ctx = copy.getContext("2d");
    ctx?.clearRect(0, 0, w, h);
    for (const one of [film, marks]) {
      if (!one.width || !one.height) continue;
      const by = Math.min(w / one.width, h / one.height);
      const [iw, ih] = [one.width * by, one.height * by];
      ctx?.drawImage(one, (w - iw) / 2, (h - ih) / 2, iw, ih);
    }
  }

  const film: FilmPause = {
    lay: () => [],
    hits: () => false,
    waits() {
      waiting = true;
    },
    seen(at, over) {
      if (!at || !over || !box) {
        if (look?.kind === "film") put(undefined);
        return;
      }
      const from = box.getBoundingClientRect();
      keep(over);
      put({
        kind: "film",
        view: iceView(at, over.width, over.height, rink),
        x: over.x - from.x,
        y: over.y - from.y,
      });
    },
  };
  return {
    film,
    above(view: Overhead, root: HTMLElement | null) {
      if (!root || !box) return;
      const [over, from] = [
        root.getBoundingClientRect(),
        box.getBoundingClientRect(),
      ];
      put({
        kind: "above",
        view: fromAbove(view, view.rink),
        x: over.x - from.x,
        y: over.y - from.y,
      });
    },
    /** The box, the film's own element, and the size of the ice. */
    on(next: HTMLElement | null, film: typeof source, ice?: Sheet) {
      box = next;
      source = film;
      if (ice) rink = ice;
    },
    get: () => look,
    rink: () => rink,
    /** Nothing moves and nothing is on its way. */
    stands: () => !waiting && !!look && performance.now() - moved > STANDS,
    copy: () => copy,
    hear(tell: () => void) {
      heard.add(tell);
      return () => void heard.delete(tell);
    },
  };
}
export type Eye = ReturnType<typeof makeEye>;

/** The place of the ice under a point of the box; nothing beside the picture. */
export function iceUnder(eye: Eye, [x, y]: Point): Point | null {
  const look = eye.get();
  if (!look) return null;
  const { view } = look;
  const at: Point = [x - look.x, y - look.y];
  return at[0] < 0 || at[1] < 0 || at[0] > view.width || at[1] > view.height
    ? null
    : view.ice(...at);
}

/** Two listeners to the film where it takes one. */
export function together(
  a: FilmPause | undefined,
  b: FilmPause | undefined,
): FilmPause | undefined {
  if (!a || !b) return a ?? b;
  return {
    lay: (fine) => [...a.lay(fine), ...b.lay(fine)],
    hits: (event) => a.hits(event) || b.hits(event),
    seen(at, over) {
      a.seen(at, over);
      b.seen(at, over);
    },
    waits() {
      a.waits();
      b.waits();
    },
  };
}
