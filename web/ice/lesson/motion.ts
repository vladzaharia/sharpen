import type { Point } from "../../../src/training/motion";
import { dimensions, FOOT, newStance, P } from "../motion/stance";
import type { Part } from "./plays";

type Route = (percent: number) => Point;
const rad = Math.PI / 180;
const wave = (t: number) => Math.cos(t * Math.PI * 2);
const blend = (from: number, to: number, amount: number) =>
  from + (to - from) * amount;
function ease(from: number, to: number, value: number) {
  const t = Math.max(0, Math.min(1, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

function facing({ face }: Part, time: number) {
  let [start, from] = face[0] ?? [0, 0];
  for (const [end, to] of face) {
    if (time < end) return blend(from, to, ease(start, end, time)) * rad;
    start = end;
    from = to;
  }
  return from * rad;
}

/** Cumulative metres for the stride phase. This samples the route for distance
 * alone. Both the exact skater and puck positions still come from their host. */
function strides(way: Route, part: Part) {
  const table = new Float32Array(101);
  let [x, y] = way(0);
  let travel = 0;
  for (let i = 1; i <= 100; i++) {
    const [a, b] = way(i);
    const heading = facing(part, i - 0.5);
    const along = (a - x) * Math.cos(heading) + (b - y) * Math.sin(heading);
    const sign = part.move === "backward" && along < 0 ? -1 : 1;
    travel += sign * FOOT * Math.hypot(a - x, b - y);
    table[i] = travel;
    x = a;
    y = b;
  }
  return (time: number) => {
    const index = Math.floor(time);
    return blend(
      table[index] ?? travel,
      table[index + 1] ?? travel,
      time - index,
    );
  };
}

/** The Glide, Stride, Backward, Pass and goalie Shuffle forms adapted for the
 * shared solver. Local axes are ahead, left, up in metres. No fitting, history
 * or clock here. Seeking directly into a catch produces the same grip. */
export function performer(
  part: Part,
  duration: number,
  way: Route,
  puck: Route,
) {
  const pose = newStance(true);
  const goalie = part.move === "shuffle";
  const { shaft, blade } = dimensions(goalie);
  const hand = part.shoots === "right" ? 1 : -1;
  const travel = strides(way, part);
  pose.shoots = part.shoots;
  pose.stick = 1;
  pose.known.fill(1);
  pose.hold[0] = 1;
  pose.hold[1] = goalie ? 0 : 1;
  let c = 1;
  let s = 0;
  function put(
    buffer: Float32Array,
    index: number,
    ahead: number,
    left: number,
    up: number,
  ) {
    buffer[3 * index] = c * ahead - s * left;
    buffer[3 * index + 1] = up;
    buffer[3 * index + 2] = -s * ahead - c * left;
  }

  function sample(time: number, [x, y]: Point, disk: Point) {
    const { points, ways } = pose;
    const heading = facing(part, time);
    c = Math.cos(heading);
    s = Math.sin(heading);
    const t = (time * duration) / 100;
    const start = Math.max(0, time - 2);
    const end = Math.min(100, time + 2);
    const [ax, ay] = way(start);
    const [bx, by] = way(end);
    const k = (FOOT * 100) / ((end - start) * duration);
    const vx = k * (bx - ax);
    const vy = k * (by - ay);
    pose.velocity[0] = vx;
    pose.velocity[2] = -vy;
    const speed = Math.hypot(vx, vy);
    const moving = ease(0.04, 0.85, speed);
    const skate = part.move === "stride" ? ease(0.42, 2.3, speed) : 0;
    const cut = part.move === "backward" ? ease(0.05, 1, -vx * c - vy * s) : 0;
    const distance = travel(time);
    const phase = distance / 3.35 + (part.foot === "left" ? 0.5 : 0);
    const shift = wave(phase - 0.79);
    const breath = wave(t / 3);
    let reach = 0;
    let load = 0;
    let finish = 0;
    let dx = 0;
    let dy = 0;

    // Read only the declared contact window. Approach its catch and follow
    // through from its release in the player's frame, never chase a free puck.
    for (const [caught, sent] of part.controls ?? []) {
      const near = Math.max(caught, Math.min(sent, time));
      const elapsed = ((time - near) * duration) / 100;
      const weight = 1 - ease(0, elapsed < 0 ? 0.42 : 0.34, Math.abs(elapsed));
      if (sent < 100) {
        const release = ((time - sent) * duration) / 100;
        load += ease(-0.6, -0.23, release) * (1 - ease(-0.23, 0.06, release));
        finish += ease(-0.13, 0.18, release) * (1 - ease(0.18, 0.56, release));
      }
      if (!weight) continue;
      reach = weight;
      const [px, py] = near === time ? disk : puck(near);
      const [mx, my] = near === time ? [x, y] : way(near);
      const turn = near === time ? heading : facing(part, near);
      const a = (px - mx) * FOOT;
      const b = (py - my) * FOOT;
      dx = Math.cos(turn) * a + Math.sin(turn) * b;
      dy = Math.cos(turn) * b - Math.sin(turn) * a;
    }

    const shuffle = distance / 0.46;
    const slide = goalie ? ease(0.04, 0.55, speed) : 0;
    const sway = goalie
      ? 0.03 * wave(t / 4 - 0.2) + 0.04 * slide * wave(shuffle - 0.36)
      : blend(0.04 * wave(t / 4 - 0.25), 0.12 * shift, skate) +
        0.07 * cut * wave(phase - 0.36);
    const height =
      (goalie ? 0.7 : 0.835 - 0.05 * moving - 0.04 * cut) +
      0.006 * breath +
      0.012 * skate * wave(2 * phase - 0.55) -
      0.025 * load;
    const hip = goalie
      ? -0.15
      : -0.1 + 0.04 * moving + 0.06 * skate - 0.06 * load + 0.1 * finish;
    const lean =
      rad *
      (goalie ? 38 - breath : 39 + 4 * moving + 8 * skate - 9 * cut + 2 * load);
    const twist =
      rad *
      (goalie
        ? 0
        : hand * (16 - 24 * load + 7 * finish) -
          16 * skate * wave(phase - 0.15) -
          9 * cut * wave(phase - 0.3));
    const chest = hip + 0.45 * Math.sin(lean);
    const high = height + 0.45 * Math.cos(lean);
    put(points, P.neck, chest + 0.08, sway, high + 0.09);
    put(points, P.head, chest + 0.16, sway, high + 0.36);
    const focus = Math.atan2(
      (disk[1] - y) * c - (disk[0] - x) * s,
      Math.max(3, (disk[0] - x) * c + (disk[1] - y) * s),
    );
    const gaze =
      Math.max(-0.86, Math.min(0.86, focus)) *
      (goalie ? 1 : 0.8 - 0.56 * reach);
    const tip = (goalie ? -8 : -4 - 10 * load) * rad;
    put(
      pose.look,
      0,
      Math.cos(gaze) * Math.cos(tip),
      Math.sin(gaze) * Math.cos(tip),
      Math.sin(tip),
    );

    for (let i = 0; i < 2; i++) {
      const sign = i ? 1 : -1;
      const footPhase = phase + i * 0.5;
      const u = footPhase - Math.floor(footPhase);
      const push = ease(0.26, 0.63, u) * (1 - ease(0.63, 0.98, u));
      const lift = 0.105 * skate * ease(0.6, 0.79, u) * (1 - ease(0.79, 1, u));
      const arc = (cut * (1 + wave(u - 0.36))) / 2;
      const gather = Math.max(0, Math.sin((shuffle + i / 2) * 2 * Math.PI));
      const ahead = goalie
        ? 0
        : 0.04 * moving +
          sign * (0.047 + 0.07 * reach) +
          skate * (0.09 - 0.39 * push) +
          0.22 * arc;
      const apart = goalie
        ? 0.4 - 0.14 * slide * gather
        : 0.21 - 0.04 * moving + skate * (0.35 * push - 0.07) + 0.23 * arc;
      const point =
        heading +
        sign *
          rad *
          (goalie
            ? 12 + 12 * slide * gather
            : 9 * (1 - moving) + 25 * skate * push + 15 * arc);
      pose.skates[2 * i] = Math.cos(point);
      pose.skates[2 * i + 1] = -Math.sin(point);
      pose.onIce[i] = 1 - ease(0, 0.034, lift);
      put(points, i ? P.lAnkle : P.rAnkle, ahead, sign * apart, 0.13 + lift);
      put(
        points,
        i ? P.lKnee : P.rKnee,
        ahead * 0.5 + 0.24,
        sign * apart * 0.72,
        0.45,
      );
      put(points, i ? P.lHip : P.rHip, hip, sway + sign * 0.11, height);
      put(
        ways,
        2 + i,
        1,
        sign * (goalie ? -0.1 : 0.06 + 0.22 * push * skate),
        0,
      );
      const shoulder = chest - sign * 0.2 * Math.sin(twist);
      const side = sway + sign * 0.2 * Math.cos(twist);
      put(points, i ? P.lShoulder : P.rShoulder, shoulder, side, high);
      put(
        points,
        i ? P.lElbow : P.rElbow,
        shoulder - 0.09,
        side + sign * 0.16,
        high - 0.23,
      );
      // The top glove can be level with the shoulder. Pull its elbow
      // back to keep the bend plane away from the compressed forearm.
      if (!goalie && sign === hand) put(ways, i, -1, -0.4 * sign, 0.1);
      else put(ways, i, -0.45, sign * 0.64, -0.6);
    }

    // The heel, both grips and shaft move together. Offset the face of the
    // blade by a puck radius. Its centre stays on the original route.
    const topX = goalie ? 0.33 : chest - 0.12;
    const topY = goalie ? -0.41 : sway + hand * (0.38 - 0.04 * load);
    const held = goalie ? 0.6 : 0.1;
    const rest = shaft - held;
    const highBlade = blade + 0.075 * finish * (1 - reach);
    const angle = rad * (goalie ? 78 : hand * (-32 + 20 * finish - 10 * load));
    const run = Math.sqrt(
      rest ** 2 - ((goalie ? 0.68 : 0.92) - highBlade) ** 2,
    );
    const axis = Math.atan2(dy - topY, dx - topX);
    const aimX = dx - 0.105 * Math.cos(axis) + 0.038 * hand * Math.sin(axis);
    const aimY = dy - 0.105 * Math.sin(axis) - 0.038 * hand * Math.cos(axis);
    const heelX = blend(topX + run * Math.cos(angle), aimX, reach);
    const heelY = blend(topY + run * Math.sin(angle), aimY, reach);
    const rx = (heelX - topX) / rest;
    const ry = (heelY - topY) / rest;
    const rz = -Math.sqrt(Math.max(0, 1 - rx * rx - ry * ry));
    const line = Math.hypot(rx, ry) || 1;
    const point = (joint: number, fromButt: number) => {
      const along = fromButt - shaft;
      put(
        points,
        joint,
        heelX + rx * along,
        heelY + ry * along,
        highBlade + rz * along,
      );
    };
    point(P.butt, 0);
    point(P.heel, shaft);
    put(
      points,
      P.toe,
      heelX + (rx * 0.29) / line,
      heelY + (ry * 0.29) / line,
      highBlade,
    );
    put(ways, 6, rx / line, ry / line, 0);
    put(ways, 4, rx, ry, rz);
    put(ways, 5, rx, ry, rz);
    point(hand === 1 ? P.lWrist : P.rWrist, held);
    if (goalie) put(points, P.lWrist, 0.37, 0.45 + sway, 0.8 + 0.012 * breath);
    else point(hand === 1 ? P.rWrist : P.lWrist, held + 0.41 + 0.04 * load);
    return pose;
  }
  return sample;
}
