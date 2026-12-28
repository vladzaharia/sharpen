// The two lines that lie on the ice: my own last seconds, and the puck's. Worked
// from the film's time alone, so a jump, a step back or half speed gives the same
// picture as playing. Everything is in feet of the ice until it is drawn.
import type { XY } from "../../../../src/team/coaching/record/form";
import type { Point as Pixel } from "./lens";
import type { layers, Point } from "./world/layers";

export type Layers = Omit<ReturnType<typeof layers>, "pathAt">;

/** What this device keeps: one of four words. */
const words = ["me", "puck", "both", "off"] as const;
export type Trails = (typeof words)[number];
const KEY = "hone:trails";

/** Nothing: nobody chose on this device yet. */
export function readTrails(): Trails | undefined {
  try {
    const kept = localStorage.getItem(KEY);
    return words.find((word) => word === kept);
  } catch {
    return undefined;
  }
}

export function keepTrails(word: Trails) {
  try {
    localStorage.setItem(KEY, word);
  } catch {
    // A private window keeps it until the page closes.
  }
}

export type Shown = { me: boolean; puck: boolean };

/** Unasked: mine always, the puck where the record is sure enough of it. */
export const shownBy = (word: Trails | undefined, steady: boolean): Shown =>
  word
    ? {
        me: word === "me" || word === "both",
        puck: word !== "me" && word !== "off",
      }
    : { me: true, puck: steady };

export const wordOf = ({ me, puck }: Shown): Trails =>
  me ? (puck ? "both" : "me") : puck ? "puck" : "off";

const RATE = 10;
/** `least`: a shorter piece is left out, so nothing blinks. In seconds. */
const ME = { long: 4, least: 0.4, thin: 0.34, wide: 1.15, edge: 0.17 };
/** How strong each second of mine is, the newest first. */
const FADE = [1, 0.74, 0.5, 0.28];
const PUCK = {
  film: 1,
  above: 2,
  least: 0.5,
  half: 0.42,
  tail: 0.14,
  edge: 0.2,
};
/** Feet a second at which my line is at its widest. */
const FAST = 28;
/** The ring around me on the film, in feet. */
export const RING = 3;

const clamp = (v: number, low = 0, high = 1) =>
  Math.min(high, Math.max(low, v));
const mix = (a: number, b: number, k: number) => a + (b - a) * k;

export type Spot = { x: number; y: number; v: number; q: number };

/** The stretches without a hole, nothing joined across one. */
export function pieces(
  points: Point[],
  least: number,
  fits: (point: Point) => boolean,
): Spot[][] {
  const found: Spot[][] = [];
  let open: Spot[] = [];
  const close = () => {
    const [first, last] = [open[0], open.at(-1)];
    if (first && last && last.q - first.q >= least - 1e-6) found.push(open);
    open = [];
  };
  for (const point of points) {
    if (!point.ice || !fits(point)) close();
    else
      open.push({
        x: point.ice[0],
        y: point.ice[1],
        v: point.speed ?? 0,
        q: point.at,
      });
  }
  close();
  return found;
}

/** The part of a line between two times, its ends between two places. */
export function between(line: Spot[], from: number, to: number): Spot[] {
  const at = (q: number): Spot | undefined => {
    const i = line.findIndex((spot) => spot.q >= q);
    const [a, b] = [line[i - 1], line[i]];
    if (b?.q === q) return b;
    if (!a || !b) return;
    const k = (q - a.q) / (b.q - a.q || 1);
    return { x: mix(a.x, b.x, k), y: mix(a.y, b.y, k), v: mix(a.v, b.v, k), q };
  };
  const [first, last] = [at(from), at(to)];
  return [
    ...(first ? [first] : []),
    ...line.filter((spot) => spot.q > from && spot.q < to),
    ...(last && last !== first ? [last] : []),
  ];
}

/** Takes the front off, so a line ends at the ring and not under the skater. */
export function short(line: Spot[], feet: number): Spot[] {
  const head = line.at(-1);
  const left = line.slice();
  const far = (spot: Spot) =>
    head ? Math.hypot(head.x - spot.x, head.y - spot.y) : 0;
  while (left.length > 1) {
    const [b, a] = left.slice(-2) as [Spot, Spot];
    const [db, da] = [far(b), far(a)];
    if (db > feet) {
      const k = clamp((feet - da) / (db - da || 1));
      left[left.length - 1] = {
        x: mix(a.x, b.x, k),
        y: mix(a.y, b.y, k),
        v: a.v,
        q: mix(a.q, b.q, k),
      };
      return left;
    }
    left.pop();
  }
  return [];
}

/** How many feet of the ice one pixel of the screen is, across a line. */
export type Fine = (x: number, y: number, across: XY) => number;
export type Paint = "me" | "me-edge" | "puck" | "puck-edge" | "guess";
/** A flat piece on the ice: its outline in feet, and what it is painted with. */
export type Shape<P extends string = Paint> = {
  paint: P;
  alpha: number;
  outline: XY[];
};
/** While the film stands still a tape and everybody's way lie there too. */
export type Piece = Shape<Paint | "tape" | "way"> & {
  /** The colour of a team, in place of the paint's own. */
  fill?: string;
};

/** A line with its own width at each place, over its two edges. */
export function band<P extends string>(
  line: Spot[],
  half: (spot: Spot) => { feet: number; pixels: number },
  edge: { feet: number; pixels: number } | undefined,
  fine: Fine,
  paint: P,
  rim: P,
  alpha: number,
  strong = alpha,
): Shape<P>[] {
  if (line.length < 2) return [];
  // Two places that nearly fall together say nothing of the way: the next one
  // that is a foot off does.
  const beside = (i: number, step: 1 | -1) => {
    const here = line[i] as Spot;
    let there = here;
    for (let j = i + step; line[j]; j += step) {
      there = line[j] as Spot;
      if (Math.hypot(there.x - here.x, there.y - here.y) >= 1) break;
    }
    return there;
  };
  const cuts = line.map((spot, i) => {
    const [a, b] = [beside(i, -1), beside(i, 1)];
    const long = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const across: XY = [-(b.y - a.y) / long, (b.x - a.x) / long];
    const pixel = fine(spot.x, spot.y, across);
    const wide = ({ feet, pixels }: { feet: number; pixels: number }) =>
      clamp(pixel * pixels, feet, feet * 2.4);
    const inner = wide(half(spot));
    const outer = inner + (edge ? wide(edge) : 0);
    const off = (r: number): XY => [
      spot.x + across[0] * r,
      spot.y + across[1] * r,
    ];
    return { off, inner, outer };
  });
  const between = (from: (i: number) => XY, to: (i: number) => XY): XY[] => [
    ...cuts.map((_, i) => from(i)),
    ...cuts.map((_, i) => to(cuts.length - 1 - i)),
  ];
  const at = (side: 1 | -1, which: "inner" | "outer") => (i: number) => {
    const cut = cuts[i] as (typeof cuts)[number];
    return cut.off(side * cut[which]);
  };
  return [
    ...(edge
      ? ([1, -1] as const).map((side) => ({
          paint: rim,
          alpha: strong,
          outline: between(at(side, "inner"), at(side, "outer")),
        }))
      : []),
    { paint, alpha, outline: between(at(1, "inner"), at(-1, "inner")) },
  ];
}

export function ring<P extends string>(
  x: number,
  y: number,
  fine: Fine,
  paint: P,
  { pixels, feet, wide } = { pixels: 1.6, feet: 0.36, wide: 0.86 },
): Shape<P> {
  const width = clamp(fine(x, y, [0, 1]) * pixels, feet, wide);
  const turn = Array.from({ length: 49 }, (_, i) => (i / 48) * Math.PI * 2);
  const round = (r: number) =>
    turn.map((a): XY => [x + Math.cos(a) * r, y + Math.sin(a) * r]);
  return {
    paint,
    alpha: 0.9,
    outline: [...round(RING - width / 2), ...round(RING + width / 2).reverse()],
  };
}

export type Asked = {
  at: number;
  shown: Shown;
  fine: Fine;
  /** Less motion: one tone, nothing fades. */
  still: boolean;
  /** Seen from above: how far from me my line ends, in feet. The holes in it
   * are dashes there, and the ring is the sweater's own. */
  above?: number;
};

/** Whose line is drawn beside the puck's: the one place that says it. */
export type Whose = {
  /** Whether the record has a path of theirs at all. */
  known: boolean;
  /** Ten a second from `from` to `to`, all of them. */
  read(from: number, to: number): Point[];
};

/** Whose line this is: of the key the record says for somebody, and mine without
 * one. A key that ends has nothing more to draw, and never becomes another's. */
export const lineOf = (layers: Layers, key?: string): Whose =>
  key === undefined
    ? mineOf(layers)
    : { known: true, read: (from, to) => layers.trail(key, from, to) };

/** One path of the record, whoever it is. */
export const pathOf = (layers: Layers, path: number): Whose => ({
  known: true,
  read: (from, to) => layers.trail({ path }, from, to),
});

/** Mine, from one shift into the next: those the server marked as mine. */
function mineOf(layers: Layers): Whose {
  const shifts = layers.myShifts();
  return {
    known: shifts.length > 0,
    read(from, to) {
      const points: Point[] = [];
      for (const { shift, from: on, to: off } of shifts) {
        if (off < from || on > to) continue;
        for (const [i, point] of layers.trail({ shift }, from, to).entries())
          if ((points[i]?.as ?? "none") === "none") points[i] = point;
      }
      return points;
    },
  };
}

/** Everything that lies on the ice at one moment, in the order it is drawn. */
export function trailsOf(layers: Layers, whose: Whose = lineOf(layers)) {
  // Ten times a second something new is known; the picture is drawn more often.
  let kept: { key: string; me?: Point[]; puck?: Point[] } = { key: "" };
  const read = (at: number, back: number) => {
    const tenth = Math.floor(at * RATE + 1e-6);
    const key = `${tenth} ${back}`;
    if (kept.key !== key) kept = { key };
    const stretch = (long: number, least: number) =>
      [
        Math.max(0, tenth / RATE - long - least - 0.1),
        tenth / RATE + least + 0.1,
      ] as const;
    return {
      me() {
        if (kept.me) return kept.me;
        const [from, to] = stretch(ME.long, ME.least);
        // A minute that is still on its way: the whole line waits for it.
        kept.me = layers.held(Math.max(0, at - ME.long), at)
          ? whose.read(from, to)
          : [];
        return kept.me;
      },
      puck() {
        if (kept.puck) return kept.puck;
        const [from, to] = stretch(back, PUCK.least);
        kept.puck = layers.held(Math.max(0, at - back), at)
          ? layers.trail("puck", from, to)
          : [];
        return kept.puck;
      },
    };
  };
  const fits = (above: boolean) => (point: Point) =>
    point.as === "there" && (above || !!point.film);

  /** Where I am, only while I am seen. */
  const me = (at: number, above: boolean): XY | undefined => {
    const points = read(at, above ? PUCK.above : PUCK.film).me();
    const [here] = pieces(
      points.filter((point) => Math.abs(point.at - at) <= 0.1 + 1e-6),
      0,
      fits(above),
    ).flatMap((line) => between(line, at, at));
    return here && [here.x, here.y];
  };

  return {
    /** Whether there is a path of mine in this record at all. */
    mine: whose.known,
    me,
    lay({ at, shown, fine, still, above }: Asked): Shape[] {
      const top = above !== undefined;
      const long = top ? PUCK.above : PUCK.film;
      const points = read(at, long);
      const shapes: Shape[] = [];
      const upTo = (line: Spot[], back: number, trim: number) => {
        const cut = between(line, Math.max(line[0]?.q ?? 0, at - back), at);
        // Older than now: its end is where it was last seen.
        return (line.at(-1)?.q ?? 0) >= at ? short(cut, trim) : cut;
      };
      if (shown.me && whose.known) {
        const mine = points.me();
        if (top)
          // Two dashes to a second of film, where I am only guessed.
          for (const line of pieces(mine, 0.1, (p) => p.as === "faint"))
            for (
              let k = Math.ceil(Math.max(line[0]?.q ?? 0, at - ME.long) * 5);
              k / 5 + 0.1 <= Math.min(line.at(-1)?.q ?? 0, at);
              k++
            )
              shapes.push(
                ...band(
                  between(line, k / 5, k / 5 + 0.1),
                  () => ({ feet: 0.4, pixels: 0 }),
                  undefined,
                  fine,
                  "guess",
                  "guess",
                  0.55,
                ),
              );
        for (const whole of pieces(mine, ME.least, fits(top))) {
          const line = upTo(whole, ME.long, above ?? RING);
          const steps = still
            ? [{ from: at - ME.long, to: at, alpha: 0.85 }]
            : FADE.map((alpha, i) => ({
                from: at - i - 1,
                to: at - i,
                alpha,
              })).reverse();
          for (const { from, to, alpha } of steps)
            shapes.push(
              ...band(
                between(
                  line,
                  Math.max(from, line[0]?.q ?? 0),
                  Math.min(to, line.at(-1)?.q ?? 0),
                ),
                ({ v, q }) => ({
                  feet:
                    mix(ME.thin, ME.wide, clamp(v / FAST)) *
                    (still ? 1 : mix(1, 0.62, clamp((at - q) / ME.long))),
                  pixels: 1.2,
                }),
                { feet: ME.edge, pixels: 1 },
                fine,
                "me",
                "me-edge",
                alpha,
                Math.min(1, alpha * 1.1),
              ),
            );
        }
        const here = top ? undefined : me(at, false);
        if (here) shapes.push(ring(...here, fine, "me"));
      }
      if (shown.puck)
        for (const whole of pieces(points.puck(), PUCK.least, fits(top))) {
          const line = upTo(whole, long, 0.5);
          const [first, last] = [line[0], line.at(-1)];
          if (!first || !last) continue;
          const full = Math.max(0.4, last.q - first.q);
          shapes.push(
            ...band(
              line,
              ({ q }) => {
                const k = clamp((q - first.q) / full);
                return {
                  feet: mix(PUCK.tail, PUCK.half, k),
                  pixels: mix(0.7, 1.5, k),
                };
              },
              { feet: PUCK.edge, pixels: 0.9 },
              fine,
              "puck",
              "puck-edge",
              1,
            ),
          );
        }
      return shapes;
    },
  };
}

export type Laid = ReturnType<typeof trailsOf>;

/** Paints the shapes on the film. `place` gives a place on the ice in pixels of
 * the canvas, or nothing where this picture cannot show it. */
export function paintShapes(
  ctx: CanvasRenderingContext2D,
  shapes: Piece[],
  place: (at: XY) => Pixel | null,
  ink: Record<Piece["paint"], string>,
) {
  ctx.save();
  for (const { paint, alpha, outline, fill } of shapes) {
    ctx.globalAlpha = alpha;
    ctx.fillStyle = fill ?? ink[paint];
    ctx.beginPath();
    // Both long sides at once: what this picture cannot show ends the piece.
    const half = outline.length / 2;
    let run: [Pixel, Pixel][] = [];
    const close = () => {
      const [first] = run;
      if (first && run.length > 1) {
        ctx.moveTo(...first[0]);
        for (const [left] of run.slice(1)) ctx.lineTo(...left);
        for (const [, right] of run.reverse()) ctx.lineTo(...right);
        ctx.closePath();
      }
      run = [];
    };
    for (let i = 0; i < half; i++) {
      const left = place(outline[i] as XY);
      const right = place(outline[outline.length - 1 - i] as XY);
      if (left && right) run.push([left, right]);
      else close();
    }
    close();
    ctx.fill();
  }
  ctx.restore();
}
