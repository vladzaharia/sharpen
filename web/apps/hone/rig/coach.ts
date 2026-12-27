import { MathUtils, Vector3 } from "three";
import type { Stance } from "./pose";
import { emptyStance } from "./sample";

export function moved(from: Stance, x: number, y: number, yaw = 0) {
  const next = emptyStance(),
    p = from.points;
  next.sure.set(from.sure);
  next.as.set(from.as);
  next.head = { ...from.head, turn: from.head.turn + (yaw * 180) / Math.PI };
  if (from.topHand) next.topHand = from.topHand;
  if (from.release) {
    const { edge, other } = from.release;
    next.release = {
      ...from.release,
      edge: moved(edge, x, y, yaw),
      other: other ? moved(other, x, y, yaw) : undefined,
    };
  }
  const cx = ((p[6] as number) + (p[9] as number)) / 2;
  const cy = ((p[7] as number) + (p[10] as number)) / 2;
  const sin = Math.sin(yaw),
    cos = Math.cos(yaw);
  for (let i = 0; i < 63; i += 3) {
    const u = (p[i] as number) - cx,
      v = (p[i + 1] as number) - cy;
    next.points[i] = cx + x + cos * u - sin * v;
    next.points[i + 1] = cy + y + sin * u + cos * v;
    next.points[i + 2] = p[i + 2] as number;
  }
  return next;
}

export type Advice = {
  turn?: number; // degrees on the sheet
  bend?: number; // lower hips in inches
  blade?: boolean;
  gaze?: number; // head turn relative to the chest, in degrees
};

export function centre(s: Stance) {
  const p = s.points;
  return {
    x: ((p[6] as number) + (p[9] as number)) / 2,
    y: ((p[7] as number) + (p[10] as number)) / 2,
  };
}
export function heading(s: Stance) {
  const p = s.points;
  return Math.atan2(
    (p[6] as number) - (p[9] as number),
    (p[10] as number) - (p[7] as number),
  );
}
export function hasStick(s: Stance) {
  return (
    s.as[18] !== 3 &&
    s.as[19] !== 3 &&
    s.as[20] !== 3 &&
    s.points.subarray(54, 63).every(Number.isFinite)
  );
}

function groundBlade(draft: Stance, weight: number) {
  const p = draft.points;
  const point = (i: number) => new Vector3().fromArray(p, i * 3);
  const grip = point(18);
  const heel = point(19);
  const toe = point(20);
  const length = grip.distanceTo(heel);
  const edge = toe.distanceTo(heel);
  const shaft = heel.clone().sub(grip);
  const blade = toe.clone().sub(heel);
  if (!edge || !length) return;
  // Respect shaft length and grip. If the butt is higher than the shaft
  // itself, lower both hands to make the change possible.
  const end = grip.clone();
  end.z = Math.min(grip.z, length * 0.99);
  blade.z = 0;
  if (!blade.lengthSq()) blade.set(1, 0, 0);
  shaft.z = 0;
  if (!shaft.lengthSq()) shaft.copy(blade);
  const contact = end
    .clone()
    .addScaledVector(shaft.normalize(), Math.sqrt(length ** 2 - end.z ** 2));
  contact.z = 0;
  const tip = contact.clone().addScaledVector(blade.normalize(), edge);
  if (weight < 1) {
    end.lerp(grip, 1 - weight);
    contact
      .lerp(heel, 1 - weight)
      .sub(end)
      .setLength(length)
      .add(end);
    tip
      .lerp(toe, 1 - weight)
      .sub(contact)
      .setLength(edge)
      .add(contact);
  }
  const oldAxis = heel.clone().sub(grip).normalize();
  for (const mark of [8, 13]) {
    const at = point(mark);
    const along = at.clone().sub(grip).dot(oldAxis);
    if (along < -0.25 || along > length * 0.74) continue;
    const delta = at.clone().sub(grip).addScaledVector(oldAxis, -along);
    if (delta.length() > 0.56) continue;
    at.copy(end)
      .lerp(contact, Math.max(0, along / length))
      .add(delta)
      .toArray(p, mark * 3);
  }
  end.toArray(p, 54);
  contact.toArray(p, 57);
  tip.toArray(p, 60);
}

// Author a separate drawing. Joints solved by Pose keep their original lengths.
// The record and even the caller's disposable stance are never written through.
export function suggested(
  original: Stance,
  x: number,
  y: number,
  advice: Advice,
  weight = 1,
) {
  const draft = moved(original, x, y, MathUtils.degToRad(advice.turn ?? 0));
  const { points: p } = draft;
  const depth = Math.min(
    MathUtils.clamp(advice.bend ?? 0, 0, 6) / 12,
    Math.max(0, Math.min(p[8] as number, p[11] as number) - 1.35),
  );
  if (depth) {
    const angle = heading(draft);
    for (const mark of [2, 3, 6, 7, 9, 10, 11, 12]) {
      const idx = 3 * mark + 2;
      p[idx] = (p[idx] as number) - depth;
    }
    // Keep the support and recovery skates at their actual points. Both knee
    // guides move forward so the added flexion follows the loaded edge.
    for (const mark of [1, 4]) {
      const k = 3 * mark;
      p[k] = (p[k] as number) + depth * 0.5 * Math.cos(angle);
      p[k + 1] = (p[k + 1] as number) + depth * 0.5 * Math.sin(angle);
      p[k + 2] = (p[k + 2] as number) - depth * 0.35;
    }
  }
  if (advice.blade && weight > 0 && hasStick(draft)) groundBlade(draft, weight);
  if (advice.gaze !== undefined && weight > 0) {
    const chest = MathUtils.radToDeg(
      Math.atan2(
        (p[30] as number) - (p[33] as number),
        (p[34] as number) - (p[31] as number),
      ),
    );
    const start = draft.head.as === 3 ? chest : draft.head.turn;
    const target = chest + MathUtils.clamp(advice.gaze, -75, 75);
    const delta = MathUtils.euclideanModulo(target - start + 180, 360) - 180;
    draft.head = {
      turn: start + delta * weight,
      tip: draft.head.as === 3 ? 0 : draft.head.tip * (1 - weight),
      as: 2,
      sure: 0,
    };
  }
  return draft;
}
