import { memo, type ReactNode } from "react";
import type { ExerciseId } from "../../../../src/training/away/catalog";
import { pose } from "./floor";
import { add, diff, mix, type Point, rad, sides, unit } from "./rig";

const ink = "var(--ink)";
const kit = "var(--accent)";
const line = "var(--line-strong)";
const fill = "var(--raised)";
const tone = (c: string, part: number) =>
  `color-mix(in srgb, ${c} ${part}%, var(--ground))`;
const round = (n: number) => Math.round(n * 100) / 100;
type Projected = [x: number, y: number, z: number];

function outline([x, y]: Projected, [u, v]: Projected, r: number, s: number) {
  const angle = Math.atan2(v - y, u - x);
  const dx = Math.sin(angle),
    dy = -Math.cos(angle);
  return `M${round(x + dx * r)} ${round(y + dy * r)}L${round(u + dx * s)} ${round(v + dy * s)}a${s} ${s} 0 0 1 ${round(-2 * dx * s)} ${round(-2 * dy * s)}L${round(x - dx * r)} ${round(y - dy * r)}a${r} ${r} 0 0 1 ${round(2 * dx * r)} ${round(2 * dy * r)}Z`;
}

type Props = { id: ExerciseId; time: number; other?: boolean; label?: string };
// A projected skeletal model, not a sequence of remote images. Draw each
// segment back to front so the moving leg stays readable in both views.
export const Figure = memo(function Figure({ id, time, other, label }: Props) {
  const p = pose(id, time);
  const { pelvis, spine, across, chest, height } = p;
  const yaw =
    (other ? (p.yaw > 45 ? (p.height < 190 ? 39 : 22) : 68) : p.yaw) * rad;
  const pitch = p.pitch * rad;
  const w = height * 1.62;
  const project = (v: Point): Projected => {
    const [x, y, z] = diff(v, p.center);
    const d = z * Math.cos(yaw) - x * Math.sin(yaw);
    return [
      round(w / 2 + x * Math.cos(yaw) + z * Math.sin(yaw)),
      round(height / 2 - y * Math.cos(pitch) + d * Math.sin(pitch)),
      d * Math.cos(pitch) + y * Math.sin(pitch),
    ];
  };
  const layers: { depth: number; node: ReactNode }[] = [];
  function part(
    a: Point,
    b: Point,
    r: number,
    s: number,
    color: string,
    order = 0,
  ) {
    const u = project(a),
      v = project(b);
    const d = outline(u, v, r, s);
    layers.push({
      depth: (u[2] + v[2]) / 2 + order,
      node: <path key={layers.length} d={d} fill={color} />,
    });
  }
  function dot(pos: Point, r: number, color: string, order = 0) {
    const [cx, cy, depth] = project(pos);
    layers.push({
      depth: depth + order,
      node: <circle key={layers.length} cx={cx} cy={cy} r={r} fill={color} />,
    });
  }
  const base = add(pelvis, spine, 7);
  const mid = add(pelvis, spine, 24);
  const shoulders = add(pelvis, spine, 51);
  const nape = add(shoulders, spine, 8);
  const top = add(nape, spine, 12);
  const face = add(top, chest, 2.2);
  const center = project(mid);
  const left = project(add(shoulders, across, -17));
  const right = project(add(shoulders, across, 17));
  const kitSize =
    10 +
    Math.min(1, Math.hypot(left[0] - right[0], left[1] - right[1]) / 34) * 7;
  const waist = round(kitSize * 0.82);
  const neckline = round(kitSize * 0.95);
  const kitEdge = tone(kit, 75);
  // The jersey and shorts have contiguous silhouettes regardless of yaw.
  part(add(pelvis, across, -8), add(pelvis, across, 8), 10, 10, tone(ink, 45));
  part(base, mid, waist, round(waist * 0.91), kitEdge);
  part(mid, add(shoulders, spine, -6), round(waist * 0.95), neckline, kit);
  part(add(shoulders, across, -14), add(shoulders, across, 14), 8.4, 8.4, kit);
  part(add(base, spine, -3), add(base, spine, 4), waist, waist, kit, 1);
  part(shoulders, nape, 6, 5, tone(ink, 69), 2);
  part(add(top, spine, -6), face, 7, 9, tone(ink, 87), 2);
  part(
    add(top, spine, 1),
    add(add(top, spine, 4), chest, 1),
    9.6,
    9,
    tone(ink, 39),
    3.5,
  );
  part(
    add(top, chest, 8),
    add(add(top, chest, 10), spine, -2),
    1.6,
    1.4,
    tone(ink, 87),
    3,
  );
  for (const l of [p.left, p.right]) {
    const { hip, knee, ankle, foot, shoulder, elbow, wrist } = l;
    const near = project(shoulder)[2] > center[2];
    const order = near ? 4 : -5;
    const skin = tone(ink, near ? 86 : 59),
      muscle = tone(ink, near ? 75 : 52);
    const shorts = tone(ink, near ? 42 : 31);
    part(mix(hip, knee, 0.47), knee, 7.8, 6, skin, order);
    const hem = mix(hip, knee, 0.6);
    part(hip, hem, 10, 8.2, shorts, order + 2);
    part(mix(hip, knee, 0.47), hem, 8.6, 8.3, shorts, order + 3);
    part(knee, mix(knee, ankle, 0.37), 5.9, 6.4, muscle, order);
    part(mix(knee, ankle, 0.37), ankle, 6.4, 3.6, muscle, order + 0.2);
    part(mix(knee, ankle, 0.72), ankle, 4.5, 4.3, tone(ink, 96), order + 1);
    const tip = add(ankle, unit(foot), 15);
    const down: Point =
      Math.abs(foot[0]) === 1 ? [0, 0, 1] : [0, -foot[2], foot[1]];
    const sole = unit(down);
    const heel = add(add(ankle, unit(foot), -3), sole, 3);
    const toe = add(tip, sole, 4);
    part(heel, toe, 5.3, 4.3, tone(ink, 45), order + 2);
    part(
      add(heel, sole, 3.3),
      add(toe, sole, 2.5),
      1.6,
      1.6,
      near ? kit : tone(ink, 54),
      order + 5,
    );
    part(mix(shoulder, elbow, 0.32), elbow, 6.5, 4.8, skin, order);
    part(
      shoulder,
      mix(shoulder, elbow, 0.35),
      7.8,
      7.2,
      near ? kitEdge : kit,
      order + 1,
    );
    part(elbow, wrist, 5.2, 3.4, muscle, order + 1);
    part(
      wrist,
      wrist[1] <= 6
        ? add(wrist, p.spine, 6)
        : add(wrist, unit(diff(wrist, elbow)), 5),
      3.5,
      3.4,
      skin,
      order + 2,
    );
  }
  for (const { a, b, size, kind } of p.equipment) {
    if (kind === "ball") {
      dot(a, size / 2 + 1.2, fill, 8);
      dot(a, size / 2, kit, 9);
    } else if (kind === "weight") {
      part(a, b, 1.5, 1.5, ink, 4);
      for (const s of sides) {
        const grip = s === 1 ? a : b;
        const inside = mix(grip, s === 1 ? b : a, 0.18);
        part(grip, inside, 7.3, 7.3, tone(ink, 32), 10);
        dot(grip, 3.5, kit, 11);
      }
    } else if (kind === "band") {
      // Keep the band distinct even when it crosses the jersey.
      const edge = size / 2 + 0.9;
      part(a, b, edge, edge, fill, 13);
      part(a, b, size / 2, size / 2, kit, 14);
    } else part(a, b, size / 2, size / 2, line, -12);
  }
  const floor = project([p.center[0], 0, p.center[2]])[1];
  return (
    <svg
      className="ha-figure"
      viewBox={`0 0 ${w} ${height}`}
      width="100%"
      fill="none"
      aria-hidden={label ? undefined : true}
      role={label ? "img" : undefined}
      aria-label={label}
    >
      <rect width={w} height={height} fill={fill} />
      {p.pitch < 20 && (
        <path d={`M0 ${floor}h${w}`} stroke={line} strokeWidth={0.75} />
      )}
      {layers.sort((a, b) => a.depth - b.depth).map(({ node }) => node)}
    </svg>
  );
});
