import type { Point } from "../maps/model";
import type { SceneKind } from "./camera";

/** How one picture gives way to the next. */
type Way = {
  out: Keyframe[];
  in: Keyframe[];
  ms: number;
  /** What comes near lies on top until it is gone. */
  above?: true;
  /** Both pictures take the same time and lean on their middle. */
  whole?: true;
};
const tip = (y: number) =>
  `perspective(1100px) translateY(${y}%) rotateX(58deg) scale(.82)`;
const flat = "perspective(1100px) translateY(0) rotateX(0deg) scale(1)";
const EVEN = "cubic-bezier(.4,0,.2,1)";
/** The building opens: both floors tip back, one over the other, and the one that was asked for
 * comes flat. */
const lift = (up: 1 | -1): Way => ({
  out: [
    { transform: flat, opacity: 1, easing: EVEN },
    { transform: tip(24 * up), opacity: 1, offset: 0.42, easing: EVEN },
    { transform: tip(70 * up), opacity: 0 },
  ],
  in: [
    {
      transform: tip(-62 * up),
      opacity: 0,
      easing: "cubic-bezier(.2,.8,.3,1)",
    },
    { transform: tip(-24 * up), opacity: 1, offset: 0.5, easing: EVEN },
    { transform: flat, opacity: 1 },
  ],
  ms: 820,
  whole: true,
});
const MOVES = {
  dive: {
    out: [
      { scale: 1, opacity: 1 },
      { scale: 7, opacity: 0 },
    ],
    in: [
      { scale: 0.12, opacity: 0 },
      { scale: 0.5, opacity: 1, offset: 0.4 },
      { scale: 1, opacity: 1 },
    ],
    ms: 560,
    above: true,
  },
  rise: {
    out: [
      { scale: 1, opacity: 1 },
      { scale: 0.12, opacity: 0 },
    ],
    in: [
      { scale: 5, opacity: 0 },
      { scale: 1, opacity: 1 },
    ],
    ms: 480,
  },
  roof: {
    out: [
      { scale: 1, opacity: 1 },
      { scale: 0.42, opacity: 0 },
    ],
    in: [
      { scale: 2.4, opacity: 0 },
      { scale: 1, opacity: 1 },
    ],
    ms: 460,
  },
  floor: {
    out: [
      { scale: 1, opacity: 1 },
      { scale: 2.4, opacity: 0 },
    ],
    in: [
      { scale: 0.42, opacity: 0 },
      { scale: 1, opacity: 1 },
    ],
    ms: 460,
    above: true,
  },
  turn: {
    out: [
      { scale: 1, opacity: 1 },
      { scale: 0.86, opacity: 0 },
    ],
    in: [
      { scale: 1.14, opacity: 0 },
      { scale: 1, opacity: 1 },
    ],
    ms: 320,
  },
  up: lift(1),
  down: lift(-1),
} satisfies Record<string, Way>;

export type Stand = { kind: SceneKind; rink: string; level?: number };

export function moveBetween(from: Stand, to: Stand): keyof typeof MOVES {
  if (from.kind === "region") return "dive";
  if (to.kind === "region") return "rise";
  if (from.rink !== to.rink) return "turn";
  if (from.level && to.level && from.level !== to.level)
    return to.level > from.level ? "up" : "down";
  if (from.kind === "floor") return "roof";
  if (to.kind === "floor") return "floor";
  return "turn";
}

/** Plays it and takes the old picture away. */
export function pass(
  name: keyof typeof MOVES,
  old: HTMLElement,
  next: HTMLElement,
  leaves: Point,
  arrives: Point,
) {
  const way: Way = MOVES[name];
  const at = ([x, y]: Point) => `${x}px ${y}px`;
  old.style.transformOrigin = way.whole
    ? ""
    : at(name === "rise" ? arrives : leaves);
  next.style.transformOrigin = way.whole ? "" : at(arrives);
  old.style.zIndex = way.above ? "2" : "0";
  next.style.zIndex = way.above ? "0" : "1";
  const gone = () => {
    old.remove();
    next.style.zIndex = "";
  };
  old
    .animate(way.out, {
      duration: way.whole ? way.ms : way.ms * 0.72,
      easing: way.whole ? "linear" : "cubic-bezier(.4,0,.8,.6)",
      fill: "forwards",
    })
    .finished.then(gone, gone);
  next.animate(way.in, {
    duration: way.ms,
    easing: way.whole ? "linear" : "cubic-bezier(.2,.8,.2,1)",
  });
}
