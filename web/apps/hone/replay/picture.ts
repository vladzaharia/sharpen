// The canvas every box, place, trail and puck is given on, and how much of the
// world a film's picture holds of it. A 2:1 film holds 180 by 90 degrees; the
// index names the span of any other.
import {
  type ReplayLens,
  type ReplayView,
  viewStretch,
} from "../../../../src/team/coaching/replay-format";

export const across = 3840;
export const down = 1920;

/** The camera's turn, and the span of its picture where the index names one. */
export type Lens = [
  yaw: number,
  pitch: number,
  roll: number,
  wide?: number,
  high?: number,
];

const spanned = new WeakMap<ReplayView, Lens>();

/** The lens of a film's index. The same array each time, for the same index. */
export function lensOf(index: {
  lens?: ReplayLens;
  view?: ReplayView;
}): Lens | undefined {
  const { lens, view } = index;
  if (!lens || !view) return lens;
  let one = spanned.get(view);
  if (!one) {
    one = [...lens, ...view];
    spanned.set(view, one);
  }
  return one;
}

export const spanOf = (lens?: Lens): ReplayView => [
  lens?.[3] ?? 180,
  lens?.[4] ?? 90,
];

/** How high a canvas pixel is beside how wide, in this lens's picture. */
export const stretchOf = (lens?: Lens) => viewStretch(spanOf(lens));

/** Place in the picture as a share of it. Canvas pixels have integer centres. */
export const share = (x: number, y: number): [number, number] => [
  (x + 0.5) / across,
  (y + 0.5) / down,
];
