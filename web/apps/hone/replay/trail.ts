import type { ReplaySpot } from "../../../../src/team/coaching/replay-format";
import { maxObservationSeconds } from "./follow";
import type { Camera, Point } from "./lens";

const windowUs = 6_000_000;
type Sample = { at: number; spot: ReplaySpot };
export type SkateTrail = readonly Sample[];

// The caller has already checked the entire follow path, including any
// skipped pictures. The line is stricter than the camera. A declared return,
// weak mark or change of visible print cannot connect two stretches.
export function extendTrail(
  trail: SkateTrail,
  spot: ReplaySpot | undefined,
  at: number | undefined,
  seconds?: number,
): SkateTrail {
  if (
    spot?.length !== 15 ||
    spot[7] !== 2 ||
    spot[9] !== 1 ||
    spot[12] !== 1 ||
    at === undefined ||
    !Number.isSafeInteger(at) ||
    at < 0
  )
    return [];
  if (seconds !== undefined) {
    const age = Math.round(seconds * 1e6) - at;
    if (!(age >= 0 && age <= maxObservationSeconds * 1e6)) return [];
  }
  const last = trail.at(-1);
  const sample = { spot, at };
  if (!last) return [sample];
  // The same measured array can back several decoded pictures and redraws.
  if (last.spot === spot) return last.at === at ? trail : [];
  if (at - last.at < 100_000 || at - last.at > maxObservationSeconds * 1e6)
    return [];
  if (
    last.spot[13] !== 1 ||
    last.spot[0] !== spot[0] ||
    last.spot[8] !== spot[8] ||
    last.spot[14] !== spot[14]
  )
    return [sample];
  return [...trail.filter((p) => at - p.at <= windowUs), sample];
}

// Store source measurements only. Reproject every contact into this exact
// picture, including on a paused resize. No animation or extrapolated tip.
export function paintTrail(
  ctx: CanvasRenderingContext2D,
  trail: SkateTrail,
  view: Camera,
  width: number,
  height: number,
  unit: number,
  accent: string,
) {
  const last = trail.at(-1);
  if (!last || trail.length < 2) return;
  const points: Point[] = [];
  for (let i = trail.length - 1; i >= 0; i--) {
    const sample = trail[i];
    if (!sample) break;
    const p = view.project(sample.spot[1], sample.spot[2]);
    if (!p?.every(Number.isFinite)) break;
    points.push([width * p[0], height * p[1]]);
    // The canvas clips the final segment at the edge. Never connect to a
    // second visible run after the path leaves this camera.
    if (p.some((n) => n < 0 || n > 1)) break;
  }
  const head = points[0];
  if (!head || points.length < 2) return;
  ctx.save();
  // A path up the screen can otherwise run across the selected skater.
  // Mask the current box in the same perspective as the underlying video.
  const [, x, y, w, h] = last.spot;
  const box = [
    view.project(x - w / 2, y - h),
    view.project(x + w / 2, y - h),
    view.project(x + w / 2, y),
    view.project(x - w / 2, y),
  ];
  ctx.beginPath();
  ctx.rect(0, 0, width, height);
  for (const [i, corner] of box.entries()) {
    if (!corner?.every(Number.isFinite)) {
      ctx.restore();
      return;
    }
    if (i === 0) ctx.moveTo(corner[0] * width, corner[1] * height);
    else ctx.lineTo(corner[0] * width, corner[1] * height);
  }
  ctx.clip("evenodd");
  // Leave the selected skate rings and the ice inside them unobstructed.
  ctx.beginPath();
  ctx.rect(0, 0, width, height);
  ctx.moveTo(head[0] + 19 * unit, head[1]);
  ctx.ellipse(...head, 19 * unit, 11 * unit, 0, 0, Math.PI * 2);
  ctx.clip("evenodd");
  ctx.lineCap = "round";
  // Draw the full keyline first so no dark seams interrupt the accent.
  for (const outline of [true, false]) {
    ctx.strokeStyle = outline ? "black" : accent;
    ctx.globalAlpha = outline ? 0.66 : 0.94;
    for (let i = points.length - 1; i > 0; i--) {
      const a = points[i];
      const b = points[i - 1];
      if (!a || !b) continue;
      const weight = 1 - (i - 1) / (points.length - 1);
      ctx.lineWidth = unit * (0.8 + 2 * weight + (outline ? 1.6 : 0));
      ctx.beginPath();
      ctx.moveTo(...a);
      ctx.lineTo(...b);
      ctx.stroke();
    }
  }
  ctx.restore();
}
