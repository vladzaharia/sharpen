import { MathUtils } from "three";
import type { Advice } from "../apps/hone/rig/coach";
import type { Spot } from "../apps/hone/rig/demo/board";

// A short rewind into one manually placed correction. No new footage is
// generated and there is no prediction of how the other skaters react.
export const leadTime = 2;
export type Trial = {
  id: string;
  end: number;
  by: Spot;
  change: Advice;
};
export function spanAvailable(
  end: number,
  min: number,
  at: (time: number) => Spot | null | undefined,
) {
  if (end - leadTime < min - 1e-6) return false;
  let last = at(end);
  if (!last) return false;
  for (let i = 1; i <= leadTime * 10; i++) {
    const p = at(end - i / 10);
    if (
      !p ||
      !Number.isFinite(p.x + p.y + last.x + last.y) ||
      Math.hypot(p.x - last.x, p.y - last.y) >= 6
    )
      return false;
    last = p;
  }
  return true;
}
export function approach(trial: Trial, t: number) {
  const f = MathUtils.smootherstep(t, trial.end - leadTime, trial.end);
  const { change, by } = trial;
  return {
    x: f * by.x,
    y: f * by.y,
    advice: {
      turn: (change.turn ?? 0) * f,
      bend: (change.bend ?? 0) * f,
      blade: change.blade,
      gaze: change.gaze,
    },
    weight: f,
  };
}
