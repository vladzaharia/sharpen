// A drawing adapter for the older, image-only body layer. Rink coordinates
// are in feet. Results stay local to the view and never update the record.
import { MathUtils, Matrix3, Vector2, Vector3 } from "three";
import type { Stance } from "../apps/hone/rig/pose";
import { emptyStance, sample } from "../apps/hone/rig/sample";
import { type Lens, optics } from "./lens";

type Marks = {
  xy: (number[] | null)[];
  sure: (number[] | null)[];
  how: (string | null)[];
};
type Body = Marks & { from: number; stick?: Marks };
type Path = {
  id: string;
  kind?: string;
  x: (number | null)[];
  y: (number | null)[];
};
export type LiftData = {
  rate: number;
  cam?: { at: number[] };
  film?: { width: number; height: number };
  things: (Path & { from?: number; how?: string; box?: (number[] | null)[] })[];
  shifts?: (Path & { on: number })[];
  body?: {
    width: number;
    height: number;
    rate?: number;
    things: Record<string, Body>;
  };
};

const { clamp, lerp } = MathUtils;
type Pair = { point: Vector3; target: Vector2; weight: number };
type Angles = Pick<Lens, "yaw" | "pitch" | "roll">;

// With fixed orientation the film's origin and angular scale are just two
// straight-line fits. The drawn panorama has slightly non-square pixels.
function fitAngles(at: number[], pairs: Pair[], angles: Angles, width: number) {
  const projection = optics(
    { at, ...angles, pixel: 1, row: 0, column: 0 },
    0,
    0,
  );
  const rays = pairs.map((p) => projection.project(p.point));
  const centre = new Vector2(),
    mean = new Vector2();
  let mass = 0;
  for (const [i, { target, weight }] of pairs.entries()) {
    centre.addScaledVector(target, weight);
    mean.addScaledVector(rays[i] as Vector2, weight);
    mass += weight;
  }
  centre.divideScalar(mass);
  mean.divideScalar(mass);
  let uu = 0,
    vv = 0,
    ux = 0,
    vy = 0;
  for (const [i, p] of pairs.entries()) {
    const r = rays[i] as Vector2;
    const a = r.x - mean.x,
      b = r.y - mean.y;
    uu += a * a * p.weight;
    vv += b * b * p.weight;
    ux += a * (p.target.x - centre.x) * p.weight;
    vy += b * (p.target.y - centre.y) * p.weight;
  }
  const unit = Math.PI / width;
  const pixel = clamp(uu / ux, unit * 0.82, unit * 1.2);
  const pixelY = clamp(vv / vy, unit * 0.8, unit * 1.3);
  const column = centre.x - mean.x / pixel,
    row = centre.y - mean.y / pixelY;
  const lens = { at, ...angles, pixel, pixelY, column, row };
  const error = rays.map((r, i) => {
    const target = (pairs[i] as Pair).target;
    return r.set(
      column + r.x / pixel - target.x,
      row + r.y / pixelY - target.y,
    );
  });
  return { lens, error };
}

// The bottom centres of seen boxes and their places on the ice calibrate
// the camera without referring to the identity or height of a player.
function calibration(data: LiftData): Lens | null {
  const at = data.cam?.at,
    width = data.film?.width ?? data.body?.width;
  if (
    !width ||
    !at ||
    at.length !== 3 ||
    !at.every(Number.isFinite) ||
    !(Number(at[2]) > 0)
  )
    return null;
  const pairs: Pair[] = [];
  for (const path of data.things) {
    if (path.kind === "puck" || !path.box) continue;
    for (const [i, box] of path.box.entries()) {
      const x = path.x[i],
        y = path.y[i];
      if (
        !box ||
        path.how?.[i] !== "s" ||
        x == null ||
        y == null ||
        box.length < 4 ||
        !box.every(Number.isFinite) ||
        !Number.isFinite(x + y)
      )
        continue;
      pairs.push({
        point: new Vector3(x, 0, -y),
        target: new Vector2(
          Number(box[0]) + Number(box[2]) * 0.5,
          Number(box[1]) + Number(box[3]),
        ),
        weight: 1,
      });
    }
  }
  if (pairs.length < 24) return null;
  const subset = pairs.filter(
    (_, i) => i % Math.ceil(pairs.length / 512) === 0,
  );
  const spread = new Vector2();
  const anchor = (subset[0] as Pair).target;
  for (const pair of subset)
    spread.max(
      new Vector2(
        Math.abs(pair.target.x - anchor.x),
        Math.abs(pair.target.y - anchor.y),
      ),
    );
  if (spread.x < width * 0.08 || spread.y < width * 0.01) return null;
  const angles = { yaw: 0, pitch: 0, roll: 0 };
  const step = 0.0001;
  for (let pass = 0; pass < 8; pass++) {
    const { error } = fitAngles(at, subset, angles, width);
    const diff = (key: keyof Angles) => {
      const shifted = fitAngles(
        at,
        subset,
        { ...angles, [key]: angles[key] + step },
        width,
      );
      return shifted.error.map((r, i) =>
        r.sub(error[i] as Vector2).divideScalar(step),
      );
    };
    const yaw = diff("yaw"),
      pitch = diff("pitch"),
      roll = diff("roll");
    const slope = new Vector3();
    // Damped Gauss-Newton with decreasing influence for occluded box edges.
    let xx = width ** 2 * 0.002,
      yy = xx,
      zz = xx,
      xy = 0,
      xz = 0,
      yz = 0;
    for (const [i, p] of subset.entries()) {
      const x = yaw[i] as Vector2,
        y = pitch[i] as Vector2,
        z = roll[i] as Vector2,
        r = error[i] as Vector2;
      const w = p.weight;
      xx += x.dot(x) * w;
      xy += x.dot(y) * w;
      xz += x.dot(z) * w;
      yy += y.dot(y) * w;
      yz += y.dot(z) * w;
      zz += z.dot(z) * w;
      slope.x += x.dot(r) * w;
      slope.y += y.dot(r) * w;
      slope.z += z.dot(r) * w;
      p.weight = Math.min(1, (width * 0.0015) / Math.max(0.1, r.length()));
    }
    const normal = new Matrix3().set(xx, xy, xz, xy, yy, yz, xz, yz, zz);
    slope.applyMatrix3(normal.invert()).clampLength(0, 0.4);
    angles.yaw -= slope.x;
    angles.pitch -= slope.y;
    angles.roll -= slope.z;
  }
  const { lens, error } = fitAngles(at, subset, angles, width);
  const inliers = error.filter((r) => r.length() < width * 0.005);
  return inliers.length >= subset.length * 0.7 ? lens : null;
}

const feet = 1 / 0.3048;
const ankle = 0.12 * feet;
const trunk = 0.57 * feet;
const up = new Vector3(0, 0, 1);
type Ray = ReturnType<typeof optics>["ray"];
type Place = Path & { from: number };
type View = {
  across: Vector3;
  away: Vector3;
  range: number;
  height: number;
  centre: Vector3;
  motion: number;
  marks: Vector3[];
};
function given(part: Marks, i: number, n: number) {
  const xy = part.xy[i],
    how = part.how[i];
  if (
    !xy ||
    xy.length !== 2 * n ||
    !how ||
    how.length !== n ||
    !/^[sw]+$/.test(how) ||
    !xy.every(Number.isFinite)
  )
    return null;
  return xy;
}

// In the player's vertical plane, X is across the camera, Y farther
// from it, and Z above the ice. A mark determines a ray, not a depth.
function view(
  body: Body,
  i: number,
  path: Place,
  rate: number,
  camera: Lens,
  ray: Ray,
  scale: number,
): View | null {
  const xy = given(body, i, 14);
  const j = Math.round((body.from + i) * rate) - path.from;
  const x = path.x[j],
    y = path.y[j];
  if (!xy || x == null || y == null || !Number.isFinite(x + y)) return null;
  const [cx, cy, cz] = camera.at as [number, number, number];
  const away = new Vector3(x - cx, y - cy, 0),
    range = away.length();
  if (range < 1) return null;
  away.normalize();
  const across = away.clone().cross(up);
  const marks: Vector3[] = [];
  function cast(row: number[]) {
    for (let k = 0; k < row.length; k += 2) {
      const line = ray(Number(row[k]) * scale, Number(row[k + 1]) * scale);
      const d = line.x * away.x - line.z * away.y;
      if (!(d > 0.5)) return false;
      const u = (range * (line.x * across.x - line.z * across.y)) / d;
      const z = cz + (range * line.y) / d;
      if (!Number.isFinite(u + z) || Math.abs(u) > 10 || Math.abs(z) > 12)
        return false;
      marks.push(new Vector3(u, 0, z));
    }
    return true;
  }
  if (!cast(xy)) return null;
  const stick = body.stick && given(body.stick, i, 3);
  if (stick && path.kind !== "official") {
    if (
      !cast(stick) ||
      (marks[14] as Vector3).distanceTo(marks[15] as Vector3) < 0.8
    )
      marks.length = 14;
  }
  const travel =
    ((path.x[j + 1] ?? x) - (path.x[j - 1] ?? x)) * across.x +
    ((path.y[j + 1] ?? y) - (path.y[j - 1] ?? y)) * across.y;
  return {
    marks,
    across,
    away,
    range,
    height: cz,
    centre: new Vector3(x, y, 0),
    motion: Number.isFinite(travel) ? clamp(travel, -1, 1) : 0,
  };
}

// A short symmetric filter, limited to contiguous observations. A stick
// and a player can have different gaps even on the same path.
function smooth(frame: View, at: (i: number) => View | null, index: number) {
  const points = frame.marks.map((p) => p.clone());
  let mass = 1,
    held = 1;
  for (const step of [-1, 1]) {
    let stick = true;
    for (let j = 1; j <= 2; j++) {
      const near = at(index + step * j);
      if (!near) break;
      stick = stick && near.marks.length === 17;
      const weight = j === 1 ? 0.65 : 0.2;
      mass += weight;
      if (stick) held += weight;
      for (const [i, p] of points.entries()) {
        if (i >= 14 && !stick) break;
        p.addScaledVector(near.marks[i] as Vector3, weight);
      }
    }
  }
  for (const [i, p] of points.entries()) p.divideScalar(i < 14 ? mass : held);
  return points;
}

function aim(p: (i: number) => Vector3, slope: number, motion: number) {
  const centre = (i: number, j: number) => (p(i).x + p(j).x) / 2;
  const hip = centre(2, 3);
  // The signed apparent width fixes one component. Resolve the remaining
  // mirror ambiguity from torso lean, knee bend and hand position.
  const away = clamp(
    (0.55 * (p(10).x - p(11).x)) / 1.18 + (0.45 * (p(2).x - p(3).x)) / 0.74,
    -1,
    1,
  );
  const lean = p(6).x - hip;
  const knees = centre(1, 4) - 0.5 * (hip + centre(0, 5));
  const wrists = centre(8, 13) - hip;
  const rise = clamp((p(11).z - p(10).z) / (1.18 * slope), -1, 1);
  const sign =
    lean + 0.35 * knees + 0.19 * wrists + 0.15 * rise + 0.12 * motion;
  const side =
    0.7 * Math.tanh(sign * 3) * Math.sqrt(1 - away * away) +
    0.3 * clamp(sign, -1, 1);
  return new Vector3(side, away, 0).normalize();
}

// Fit the fore-aft tilt of a fixed length trunk to both projected axes.
function lean(forward: Vector3, dx: number, dz: number, slope: number) {
  let run = 0.67;
  for (let i = 0; i < 4; i++) {
    const rise = Math.sqrt(trunk * trunk - run * run);
    const a = forward.x,
      b = forward.y * slope - run / rise;
    const error =
      (dx - run * a) * a + (dz - rise - run * forward.y * slope) * b;
    run = clamp(
      run + (error + 0.28 * (0.67 - run)) / (a * a + b * b + 0.28),
      0.1,
      1.42,
    );
  }
  return run;
}

function solve(
  frame: View,
  points: Vector3[],
  body: Body,
  index: number,
  goalie: boolean,
  rightTop: boolean,
): Stance | null {
  const { range, height } = frame;
  const p = (i: number) => points[i] as Vector3;
  const hip = p(2).clone().lerp(p(3), 0.5);
  const sole = (p(0).x + p(5).x) / 2;
  const slope = (height - ankle) / range;
  if (!(slope > 0) || p(7).z - hip.z < 0.5 || Math.abs(hip.x - sole) > 2.6)
    return null;
  const forward = aim(p, slope, frame.motion);
  if (!forward.lengthSq()) return null;
  const left = up.clone().cross(forward);
  // Work in the measured path's frame. Detector ankles sit slightly above
  // the metal runner. Use the lower foot to remove a common vertical bias.
  const width = goalie ? 2.5 : 1.45;
  const spread = clamp(
    lerp(width * forward.x, (p(5).z - p(0).z) / slope, clamp(slope, 0.2, 0.65)),
    -2.7,
    2.7,
  );
  // The recorded spot is the foot of a bounding box. Give the skate
  // midpoint a foot of room. Along a ray the ankle height decreases
  // by slope times the distance away from the camera.
  const dz =
    Math.min(p(0).z + (spread * slope) / 2, p(5).z - (spread * slope) / 2) -
    ankle;
  const anchor = new Vector2(
    0.86 * sole,
    (dz * slope) / (slope * slope + 0.14),
  ).clampLength(0, 0.95);
  const shift = sole - anchor.x;
  function at(i: number, depth: number) {
    const mark = p(i);
    return new Vector3(
      mark.x * (1 + depth / range) - shift,
      depth,
      mark.z + ((mark.z - height) * depth) / range,
    );
  }
  const legs = [
    at(0, anchor.y - spread / 2),
    at(5, anchor.y + spread / 2),
  ] as const;
  const floor = Math.min(legs[0].z, legs[1].z);
  const bias = clamp(0.32 * (floor - ankle), -0.28, 0.4);
  const lift = (i: number, v: number) => at(i, v).addScaledVector(up, -bias);
  for (const leg of legs) leg.z = ankle + clamp(leg.z - floor, 0, 0.58);
  const pelvis = lift(2, anchor.y - 0.12 * forward.y).lerp(
    lift(3, anchor.y - 0.12 * forward.y),
    0.5,
  );
  pelvis.z = clamp(pelvis.z, goalie ? 1.22 : 1.72, 3.19);
  // Both runners must be reachable without stretching a shin.
  for (const [i, foot] of legs.entries()) {
    const joint = pelvis
      .clone()
      .addScaledVector(left, (i ? 1 : -1) * 0.11 * feet);
    const flat = (foot.x - joint.x) ** 2 + (foot.y - joint.y) ** 2;
    const span = 0.89 * feet - 0.018;
    if (flat > span * span - 0.8) return null;
    pelvis.z = Math.min(pelvis.z, foot.z + Math.sqrt(span * span - flat));
  }
  const run = lean(
    forward,
    p(6).x - hip.x,
    p(6).z - hip.z,
    (height - hip.z) / range,
  );
  const axis = forward
    .clone()
    .multiplyScalar(run)
    .setZ(Math.sqrt(trunk * trunk - run * run));
  const neck = pelvis.clone().add(axis);
  const shoulders = pelvis.clone().addScaledVector(axis, 0.45 / 0.57);
  const head = lift(7, neck.y + 0.17 * forward.y).sub(neck);
  head.x = clamp(head.x, -0.35, 0.35);
  head.z = Math.max(0.6, head.z);
  head.setLength(0.29 * feet).add(neck);
  const joints: Vector3[] = [];
  joints[6] = neck;
  joints[7] = head;
  for (const s of [-1, 1]) {
    const right = s < 0;
    const foot = right ? legs[0] : legs[1];
    const base = pelvis.clone().addScaledVector(left, s * 0.11 * feet);
    const knee = lift(
      right ? 1 : 4,
      (foot.y + base.y) / 2 + 0.8 * forward.y + s * 0.17 * left.y,
    );
    joints[right ? 0 : 5] = foot;
    joints[right ? 1 : 4] = knee;
    joints[right ? 2 : 3] = base;
    const shoulder = shoulders.clone().addScaledVector(left, s * 0.2 * feet);
    const elbow = lift(
      right ? 9 : 12,
      shoulder.y - 0.15 * forward.y + s * 0.48 * left.y,
    );
    const wrist = lift(
      right ? 8 : 13,
      shoulder.y + 1.08 * forward.y - s * 0.2 * left.y,
    );
    wrist.sub(shoulder).clampLength(0, 1.89).add(shoulder);
    joints[right ? 10 : 11] = shoulder;
    joints[right ? 9 : 12] = elbow;
    joints[right ? 8 : 13] = wrist;
  }
  const out = emptyStance();
  function put(v: Vector3, i: number, filled = false) {
    const world = frame.centre
      .clone()
      .addScaledVector(frame.across, v.x)
      .addScaledVector(frame.away, v.y)
      .setZ(v.z);
    world.toArray(out.points, 3 * i);
    const part = i >= 18 ? body.stick : body;
    const j = i >= 18 ? i - 18 : i;
    out.as[i] = !filled && part?.how[index]?.[j] === "s" ? 1 : 2;
    out.sure[i] = filled
      ? 0
      : Math.round(100 * clamp(part?.sure[index]?.[j] ?? 0, 0, 1));
  }
  if (points.length === 17) {
    const stick = equipment(
      p,
      lift,
      joints,
      forward,
      left,
      slope,
      goalie,
      goalie || rightTop,
    );
    if (stick) {
      put(stick.butt, 18);
      put(stick.heel, 19);
      const collapsed =
        (frame.marks[15] as Vector3).distanceTo(frame.marks[16] as Vector3) <
        0.1;
      put(stick.toe, 20, stick.inferred || collapsed);
    }
  }
  for (const [i, v] of joints.entries()) put(v, i);
  return out;
}

// The observed shaft and the wrist nearest its butt determine the grip.
// Fit the fixed-length shaft with an ice contact unless a lifted heel is
// supported by the sight line. A coincident toe is a direction estimate.
function equipment(
  p: (i: number) => Vector3,
  lift: (i: number, d: number) => Vector3,
  joints: Vector3[],
  forward: Vector3,
  left: Vector3,
  slope: number,
  goalie: boolean,
  right: boolean,
) {
  const distance = p(14).distanceTo(p(15));
  if (distance < 0.8 || distance > 7) return null;

  const top = right ? 8 : 13,
    other = right ? 13 : 8;
  if (!goalie && p(top).distanceTo(p(14)) > 1.65) return null;
  const hand = joints[top] as Vector3;
  const butt = lift(14, hand.y).lerp(hand, goalie ? 0 : 0.65);
  const raw = lift(15, butt.y);
  const length = ((goalie ? 1298 : 1442) * feet) / 1000;
  const dx = clamp(raw.x - butt.x, -length + 0.05, length - 0.05);
  const ground = Math.sqrt(Math.max(0, length * length - butt.z ** 2));
  const observed = Math.max(0, raw.z - ground * slope - 0.2);
  const height = clamp(
    Math.max(
      observed,
      Math.min(0.38, 0.4 * (butt.z - Math.sqrt(length * length - dx * dx))),
    ),
    0,
    Math.max(0, butt.z),
  );
  const flat = Math.sqrt(
    Math.max(0.01, length * length - (butt.z - height) ** 2),
  );
  const guide = forward
    .clone()
    .addScaledVector(left, right ? 0.85 : -0.85)
    .normalize();
  const depth = clamp((raw.z - height) / slope, -flat, flat);
  const otherDepth = Math.sqrt(Math.max(0, flat * flat - dx * dx));
  const towards = lerp(guide.y * flat, depth, 0.7);
  const direction = new Vector3(
    dx,
    lerp(towards, Math.tanh(towards) * otherDepth, 0.66),
    0,
  );
  if (direction.lengthSq() < 0.01) direction.copy(guide);
  direction.normalize();
  const heel = butt.clone().addScaledVector(direction, flat).setZ(height);
  const axis = heel.clone().sub(butt).normalize();
  joints[top] = butt
    .clone()
    .addScaledVector(axis, (goalie ? 0.595 : 0.04) * feet);
  if (!goalie) {
    const line = p(15).clone().sub(p(14));
    const delta = p(other).clone().sub(p(14));
    const k = clamp(delta.dot(line) / line.lengthSq(), 0, 1);
    const miss = delta.addScaledVector(line, -k).length();
    const lower = butt
      .clone()
      .addScaledVector(axis, clamp(k * length, 0.8, 2.3));
    (joints[other] as Vector3).lerp(
      lower,
      1 - MathUtils.smoothstep(miss, 0.24, 0.6),
    );
  }
  const edge = p(16).clone().sub(p(15));
  const inferred = edge.length() < 0.1;
  if (!inferred) {
    edge.set(edge.x, clamp(edge.z / slope, -1, 1), 0).normalize();
    const turn = Math.atan2(
      direction.x * edge.y - direction.y * edge.x,
      direction.dot(edge),
    );
    direction.applyAxisAngle(
      up,
      clamp(turn, -0.8, 0.8) *
        MathUtils.smoothstep(p(16).distanceTo(p(15)), 0.09, 0.4),
    );
  }
  return {
    butt,
    heel,
    toe: heel.clone().addScaledVector(direction, 0.29 * feet),
    inferred,
  };
}

// A bounded, seek-independent cache. The eight samples cover the four
// interpolation keys and their neighbours for the abrupt turn correction.
function recent<T>(get: (i: number) => T) {
  const slots: { index: number; value: T }[] = [];
  return (index: number) => {
    const slot = index & 15;
    const hit = slots[slot];
    if (hit?.index === index) return hit.value;
    const value = get(index);
    slots[slot] = { index, value };
    return value;
  };
}

// The wrists frequently overlap in projection. Pick one upper hand from
// the weight of evidence within each uninterrupted run of shaft sightings.
function grips(body: Body) {
  const hands = new Int8Array(body.xy.length);
  if (!body.stick) return hands;
  let score = 0,
    start = 0;
  for (let i = 0; i <= hands.length; i++) {
    const xy = given(body, i, 14),
      stick = given(body.stick, i, 3);
    if (xy && stick) {
      const d = (j: number) =>
        Math.hypot(
          Number(xy[j]) - Number(stick[0]),
          Number(xy[j + 1]) - Number(stick[1]),
        );
      score += clamp((d(26) - d(16)) / Math.max(1, d(14)), -0.5, 0.5);
    } else {
      hands.fill(score >= 0 ? 1 : -1, start, i);
      start = i + 1;
      score = 0;
    }
  }
  return hands;
}

function reader(
  path: Place,
  body: Body,
  rate: number,
  relativeRate: number,
  camera: Lens,
  ray: Ray,
  scale: number,
) {
  const hands = grips(body);
  const frame = recent((i) =>
    view(body, i, path, relativeRate, camera, ray, scale),
  );
  const poses = (exact: boolean) =>
    recent((i) => {
      const f = frame(i);
      if (!f) return null;
      return solve(
        f,
        exact ? f.marks : smooth(f, frame, i),
        body,
        i,
        path.kind === "goalie",
        hands[i] === 1,
      );
    });
  const raw = poses(true),
    filtered = poses(false);
  const span: (Stance | null)[] = [];
  return (seconds: number, into?: Stance, exact = false) => {
    const tick = seconds * rate - body.from;
    if (!Number.isFinite(tick) || tick < -0.5 || tick >= body.xy.length - 0.5)
      return null;
    const start = Math.floor(tick) - 3;
    const get = exact ? raw : filtered;
    for (let j = 0; j < 8; j++) span[j] = get(start + j);
    const result = sample(span, tick - start, into, exact);
    if (result && result.as[18] !== 3)
      result.topHand =
        path.kind === "goalie" || hands[Math.round(tick)] === 1 ? "R" : "L";
    return result;
  };
}

export function createLift(data: LiftData, known?: Lens) {
  const camera = known ?? calibration(data);
  const paths = new Map<string, Place>();
  for (const path of data.things)
    if (path.kind !== "puck")
      paths.set(path.id, { ...path, from: path.from ?? 0 });
  for (const path of data.shifts ?? [])
    paths.set(path.id, { ...path, from: path.on });
  const source = data.body;
  const scale = source ? (data.film?.width ?? source.width) / source.width : 1;
  const rate = source?.rate ?? data.rate;
  const ray = camera && optics(camera, 0, 0).ray;
  const readers = new Map<string, ReturnType<typeof reader>>();
  return {
    camera,
    /** Exact mode skips image smoothing and supplies no unobserved skate turns.
     * All depths remain estimates in both modes. */
    at(
      pathId: string,
      time: number,
      into?: Stance,
      exact = false,
    ): Stance | null {
      if (!camera || !ray || !source || !(rate > 0)) return null;
      let read = readers.get(pathId);
      if (!read) {
        const path = paths.get(pathId),
          body = source.things[pathId];
        if (!path || !body?.xy) return null;
        read = reader(path, body, rate, data.rate / rate, camera, ray, scale);
        readers.set(pathId, read);
      }
      return read(time, into, exact);
    },
  };
}
