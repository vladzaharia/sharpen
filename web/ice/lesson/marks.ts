import { contrastingInk } from "../../../packages/ui/src/palette";
import type { Point } from "../../../src/training/motion";
import { paintPuckMark } from "../../apps/hone/replay/world/puck";
import type { IceFrame } from "../frame";
import { FOOT, P } from "../motion/stance";
import type { LessonFrame, LessonStage } from "../stage";
import { partOf } from "./plays";
import { type Prepared, rink } from "./scene";

type Path = Prepared["paths"][number];
const wrongWay = "#c0152f";

function halfway({ route }: Path) {
  const lengths = route.map(({ xy: [x, y] }, i) => {
    const [a, b] = route[i - 1]?.xy ?? [x, y];
    return Math.hypot(x - a, y - b);
  });
  let remaining = lengths.reduce((a, b) => a + b, 0) / 2;
  if (remaining < 4) return;
  for (const [i, length] of lengths.entries()) {
    const a = route[i - 1];
    const b = route[i];
    if (a && b && length >= remaining && length) {
      const u = remaining / length;
      return [
        a.xy[0] + u * (b.xy[0] - a.xy[0]),
        a.xy[1] + u * (b.xy[1] - a.xy[1]),
      ] as Point;
    }
    remaining -= length;
  }
}

/** All marks project through the same camera as the bodies. Paths use the
 * original route even when the focus ring or a sweater obscures a crossing. */
export function marks(
  ctx: CanvasRenderingContext2D,
  stage: LessonStage,
  lesson: Prepared,
) {
  const { scene, paths, cones, answer } = lesson;
  const error =
    lesson.wrong &&
    [scene.focus, "p"]
      .map((id) => {
        const path = paths.find((path) => path.id === id);
        const spot = path && halfway(path);
        return spot && { id, spot };
      })
      .find(Boolean);

  function line(a: Point, b: Point) {
    const start = stage.project(a);
    const end = stage.project(b);
    if (!start || !end) return;
    ctx.beginPath();
    ctx.moveTo(...start);
    ctx.lineTo(...end);
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = "#456580";
    ctx.setLineDash([4, 4]);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  function trail(path: Path, time: number, guides: boolean) {
    const { id, position, route } = path;
    const disk = id === "p";
    const focus = id === scene.focus;
    const broken = error && error.id === id;
    const whole = answer ? focus : guides && (disk || focus);
    const length = disk
      ? (scene.puckTrail ?? (answer ? 24 : 16))
      : focus
        ? 23
        : 14;
    const start = whole ? 0 : Math.max(0, time - length);
    const end = whole ? 100 : time;
    if (end <= start || route.length < 2) return;
    const color = broken
      ? wrongWay
      : disk
        ? "#142b3b"
        : focus
          ? "#006c7a"
          : "#4c7994";
    ctx.beginPath();
    let last: Point | null = null;
    let left = 38;
    let arrow: Point | undefined;
    let turn = 0;
    function to(xy: Point) {
      const p = stage.project(xy);
      if (p && last) {
        ctx.lineTo(...p);
        const x = p[0] - last[0];
        const y = p[1] - last[1];
        const step = Math.hypot(x, y);
        if (whole && !arrow && step && step >= left) {
          arrow = [last[0] + (x * left) / step, last[1] + (y * left) / step];
          turn = Math.atan2(y, x);
        }
        left -= step;
      } else if (p) ctx.moveTo(...p);
      last = p;
    }
    to(position(start));
    for (const key of route) {
      if (key.time > start && key.time < end) to(key.xy);
    }
    to(position(end));
    ctx.setLineDash(disk || broken ? [5, 6] : []);
    ctx.lineWidth = focus ? 2.6 : disk ? 2.2 : 1.6;
    ctx.strokeStyle = color;
    ctx.stroke();
    ctx.setLineDash([]);
    if (arrow) {
      ctx.save();
      ctx.translate(...arrow);
      ctx.rotate(turn);
      ctx.beginPath();
      ctx.moveTo(4, 0);
      ctx.lineTo(-6, -5);
      ctx.lineTo(-4, 0);
      ctx.lineTo(-6, 5);
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
      ctx.restore();
    }
  }

  function cone(spot: Point) {
    const at = stage.project(spot);
    const top = stage.project(spot, 1.25);
    if (!at || !top) return;
    const [x, y] = at;
    const height = Math.max(10, y - top[1]);
    const r = height * 0.48;
    ctx.fillStyle = "#843a11";
    ctx.beginPath();
    ctx.ellipse(x, y, r * 1.3, r * 0.43, 0, 0, 2 * Math.PI);
    ctx.fill();
    ctx.fillStyle = "#fa8217";
    ctx.beginPath();
    ctx.moveTo(x - r, y);
    ctx.lineTo(x - r * 0.18, y - height);
    ctx.lineTo(x + r * 0.18, y - height);
    ctx.lineTo(x + r, y);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "#fff8ef";
    ctx.fillRect(x - 0.55 * r, y - height * 0.55, 1.1 * r, 0.18 * height);
  }

  return (
    frame: LessonFrame,
    time: number,
    guides: boolean,
    width: number,
    height: number,
    area?: IceFrame,
  ) => {
    ctx.clearRect(0, 0, width, height);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    if (scene.guideLine)
      line(rink(scene, scene.guideLine[0]), rink(scene, scene.guideLine[1]));
    for (const [a, b, x, y] of scene.sight ?? []) {
      if (a <= time && b >= time) line([11, 42.5], rink(scene, [x, y]));
    }
    if (scene.targetRing) {
      const center = stage.project(rink(scene, scene.targetRing));
      if (center) {
        ctx.beginPath();
        ctx.ellipse(center[0], center[1], 10, 7, 0, 0, Math.PI * 2);
        ctx.strokeStyle = "#be5908";
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 0.82;
    for (const path of paths) trail(path, time, guides);
    ctx.globalAlpha = 1;
    for (const spot of cones ?? []) cone(spot);
    if (error) {
      const point = stage.project(error.spot);
      if (point) {
        const [x, y] = point;
        ctx.beginPath();
        ctx.moveTo(x - 6, y - 6);
        ctx.lineTo(x + 6, y + 6);
        ctx.moveTo(x + 6, y - 6);
        ctx.lineTo(x - 6, y + 6);
        ctx.lineWidth = 7;
        ctx.strokeStyle = "white";
        ctx.stroke();
        ctx.lineWidth = 4;
        ctx.strokeStyle = wrongWay;
        ctx.stroke();
      }
    }
    // Keep paths behind each sweater and leave the physical puck visible.
    ctx.globalCompositeOperation = "destination-out";
    ctx.fillStyle = "#000";
    const disk = frame.puck && stage.project(frame.puck, 0.046);
    const occupied: { x: number; y: number; w: number; h: number }[] = [];
    const shirts = frame.actors.flatMap(({ key, xy, label, kit, pose }) => {
      const foot = stage.project(xy);
      const head = P.head * 3;
      const top = pose
        ? stage.project(
            [
              xy[0] + (pose.points[head] ?? 0) / FOOT,
              xy[1] - (pose.points[head + 2] ?? 0) / FOOT,
            ],
            (pose.points[head + 1] ?? 1.5) / FOOT + 0.42,
          )
        : stage.project(xy, 5.8);
      if (!foot || !top) return [];
      const h = Math.max(9, foot[1] - top[1]);
      ctx.beginPath();
      ctx.ellipse(
        foot[0],
        foot[1] - h * 0.5,
        h * 0.23,
        h * 0.56,
        0,
        0,
        Math.PI * 2,
      );
      ctx.fill();
      occupied.push({
        x: foot[0],
        y: foot[1] - h * 0.5,
        w: h * 0.28,
        h: h * 0.48,
      });
      // F1 and F2 are forechecking roles. Only assigned numbers get a
      // team-coloured disc, matching the numbered players in game replay.
      const role =
        key === "-1" || key === "-2" ? "F" + partOf(key) : partOf(key);
      return [{ top, h, kit, label: label || role, assigned: !!label }];
    });
    ctx.globalCompositeOperation = "source-over";
    if (disk && frame.puck) {
      // The same tracking mark as film, centred over the regulation puck.
      // It disappears when the physical disk is big enough to follow.
      const high = stage.project(frame.puck, 1);
      if (high && disk[1] - high[1] < 18)
        paintPuckMark(ctx, { at: disk, solid: 1 }, 2.8, 0.82);
      occupied.push({ x: disk[0], y: disk[1], w: 6, h: 6 });
    }
    // Place letters after erasing every player's footprint so a second
    // player can never cut through an earlier label.
    ctx.font = "800 12px system-ui";
    ctx.textBaseline = "middle";
    ctx.textAlign = "center";
    for (const {
      top: [cx, cy],
      h,
      kit,
      label,
      assigned,
    } of shirts) {
      const half = Math.max(10, label.length * 4.5 + 4);
      const side = half + h * 0.3 + 2;
      const candidates = [
        [cx, cy - 12],
        [cx - side, cy],
        [cx + side, cy],
        [cx, cy + h + 13],
        [cx - side, cy + h / 2],
        [cx + side, cy + h / 2],
      ] as Point[];
      const free = candidates.find(
        ([x, y]) =>
          x >= (area?.x ?? 0) + half &&
          x <= (area ? area.x + area.w : width) - half &&
          y >= (area?.y ?? 0) + 10 &&
          y <= (area ? area.y + area.h : height) - 10 &&
          occupied.every(
            (slot) =>
              Math.abs(x - slot.x) >= slot.w + half + 1 ||
              Math.abs(y - slot.y) >= slot.h + 10,
          ),
      );
      if (!free) continue;
      const [x, y] = free;
      occupied.push({ x, y, w: half, h: 9 });
      ctx.beginPath();
      const ink = contrastingInk(kit.primary);
      ctx.roundRect(x - half, y - 9, half * 2, 18, assigned ? 9 : 4);
      ctx.fillStyle = assigned ? kit.primary : "#ffffff";
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = assigned
        ? ink
        : ink === "#000"
          ? kit.secondary
          : kit.primary;
      ctx.stroke();
      ctx.fillStyle = assigned ? ink : "#10203b";
      ctx.fillText(label, x, y + 0.5);
    }
    for (const { text, from, to, corner } of lesson.calls) {
      if (time < from || time > to) continue;
      ctx.font = "700 14px system-ui";
      const x = corner.endsWith("left") ? 12 : width - 12;
      const y = corner.startsWith("top") ? 24 : height - 24;
      ctx.textAlign = corner.endsWith("left") ? "left" : "right";
      ctx.lineWidth = 5;
      ctx.strokeStyle = "#f8fbfc";
      ctx.strokeText(text, x, y);
      ctx.fillStyle = "#10203b";
      ctx.fillText(text, x, y);
    }
  };
}
