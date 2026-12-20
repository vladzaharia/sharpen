import {
  puckTrailAt,
  type ReplayPuckPath,
} from "../../../../src/team/coaching/replay-puck";
import type { Mark, Point } from "./lens";

// A seek can request a later time than the picture the decoder presents.
// The newest dot must belong to the measured map on that very picture.
export function measuredPuck(
  paths: ReplayPuckPath[],
  seconds: number,
  observed: number | undefined,
  since?: number,
): ReplayPuckPath {
  if (observed === undefined) return [];
  const trail = puckTrailAt(paths, seconds);
  if (trail.at(-1)?.[0] !== observed) return [];
  return since === undefined ? trail : trail.filter(([us]) => us >= since);
}

export function puckDots(
  trail: ReplayPuckPath,
  project: (mark: Mark) => Point | null,
): Point[] {
  // Newest first. Stop at the edge so an earlier trip through this crop
  // cannot leave a disconnected trail when the camera pans or zooms.
  const dots: Point[] = [];
  for (let i = trail.length - 1; i >= 0; i--) {
    const sample = trail[i];
    if (!sample) break;
    const point = project({ x: sample[1], y: sample[2] });
    if (!point) break;
    dots.push(point);
  }
  return dots;
}

// Keep the actual pixels inside the ring visible. Only individual measured
// positions get ink, including when the spot crosses its own path.
export function paintPuck(
  ctx: CanvasRenderingContext2D,
  dots: readonly Point[],
  width: number,
  height: number,
  unit: number,
  accent: string,
) {
  const head = dots[0];
  if (!head) return;
  const x = head[0] * width;
  const y = head[1] * height;
  const radius = 6 * unit;
  ctx.save();
  ctx.strokeStyle = "black";
  ctx.fillStyle = accent;
  ctx.lineWidth = unit;
  for (let i = dots.length - 1; i > 0; i--) {
    const dot = dots[i];
    if (!dot) continue;
    const u = dot[0] * width;
    const v = dot[1] * height;
    if (Math.hypot(u - x, v - y) < radius + 5 * unit) continue;
    const weight = 1 - (i - 1) / 6;
    ctx.globalAlpha = 0.32 + 0.58 * weight;
    ctx.beginPath();
    ctx.arc(u, v, unit * (1 + weight), 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.lineWidth = unit * 3.5;
  ctx.stroke();
  ctx.strokeStyle = accent;
  ctx.lineWidth = unit * 1.8;
  ctx.stroke();
  ctx.restore();
}
