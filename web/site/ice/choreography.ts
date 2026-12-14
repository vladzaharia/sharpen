// Ice coordinates are shared by the moving picture and its printed last frame.
// Player positions are the contact point under the skates. Time is in seconds.
export type Play = "skate" | "rink" | "zam";
export type Paint = (name: string, transform: string, opacity: number) => void;
type Point = [number, number];
const idle = () => {};
type Brush = (
  name: string,
  x: number,
  y: number,
  angle?: number,
  sx?: number,
  sy?: number,
  opacity?: number,
) => void;

export const duration = { skate: 5.9, rink: 9.55, zam: 4.9 };
export const lights = 1.1;
export const puckIn = lights + 2.05;
const mix = (a: number, b: number, f: number) => a + (b - a) * f;
const unit = (v: number) => Math.max(0, Math.min(1, v));
function ease(t: number, a: number, b: number) {
  const x = unit((t - a) / (b - a));
  return x * x * (3 - 2 * x);
}
const rad = Math.PI / 180;
const fixed = (n: number) => Math.round(n * 1000) / 1000;

// Match velocities at waypoints without overshooting a stop or reversal.
function track(t: number, ...keys: Point[]) {
  const slope = (i: number) => {
    const a = keys[i],
      b = keys[i + 1];
    return a && b ? (b[1] - a[1]) / (b[0] - a[0]) : 0;
  };
  const velocity = (i: number) => {
    const a = slope(i - 1),
      b = slope(i);
    return a * b > 0 ? (2 * a * b) / (a + b) : 0;
  };
  let prev = keys[0];
  if (!prev) return 0;
  for (const [i, next] of keys.entries()) {
    if (!i) continue;
    if (t <= next[0]) {
      const h = next[0] - prev[0],
        u = unit((t - prev[0]) / h);
      return (
        mix(prev[1], next[1], u * u * (3 - 2 * u)) +
        h * u * (1 - u) * ((1 - u) * velocity(i - 1) - u * velocity(i))
      );
    }
    prev = next;
  }
  return prev[1];
}

function brush(paint: Paint, x = 0, y = 0, scale = 1, side = 1): Brush {
  return (name, dx, dy, a = 0, sx = 1, sy = sx, opacity = 1) => {
    const pos = `translate(${fixed(x + side * scale * dx)} ${fixed(y + scale * dy)})`;
    const turn = a ? `rotate(${fixed(side * a)})` : "";
    const size =
      side * sx * scale === 1 && sy * scale === 1
        ? ""
        : `scale(${fixed(side * sx * scale)} ${fixed(sy * scale)})`;
    paint(name, pos + turn + size, opacity);
  };
}

// Solve the knee/elbow from both ends. Keep blade soles planted through
// extension and both gloves on the moving shaft through the release.
function joint(
  draw: Brush,
  a: Point,
  b: Point,
  bend: number,
  upper: string,
  lower: string,
  length: number,
) {
  const dx = b[0] - a[0],
    dy = b[1] - a[1];
  const k =
    bend *
    Math.sqrt(
      Math.max(0, (length * length) / Math.max(1, dx * dx + dy * dy) - 0.25),
    );
  const pivot: Point = [a[0] + dx / 2 + dy * k, a[1] + dy / 2 - dx * k];
  const link = (name: string, start: Point, end: Point) => {
    const x = end[0] - start[0],
      y = end[1] - start[1];
    draw(
      name,
      ...start,
      Math.atan2(-x, y) / rad,
      1,
      Math.hypot(x, y) / (upper === "thigh" ? 24 : 17),
    );
  };
  link(upper, a, pivot);
  link(lower, pivot, b);
}

type Shift = {
  // Travel along the ice determines cadence, independent of camera panning.
  stride: number;
  drive: number;
  reach?: number;
  brake?: number;
  load?: number;
  follow?: number;
  cheer?: number;
  tuck?: number;
  wing?: boolean;
};
function player(
  paint: Paint,
  kit: "home" | "away",
  x: number,
  y: number,
  scale: number,
  side: number,
  {
    stride,
    drive,
    reach = 0,
    brake = 0,
    load = 0,
    follow = 0,
    cheer = 0,
    tuck = 0,
    wing = false,
  }: Shift,
): Point {
  const draw = brush(paint, x, y, scale, side);
  const phase = stride * 2 * Math.PI;
  const push = drive * (1 - cheer);
  const hip =
    -47 +
    push * 2.2 * Math.sin(2 * phase) +
    load * 7 +
    brake * 4 +
    tuck * 3 -
    cheer * 5;
  const lean =
    40 +
    push * (6 + 3 * Math.cos(2 * phase)) +
    load * 10 +
    brake * 5 -
    follow * 11 -
    36 * cheer +
    tuck * 7;
  const shoulder: Point = [
    31 * Math.sin(lean * rad),
    hip - 31 * Math.cos(lean * rad),
  ];
  const leg = (near: number) => {
    const step = phase + (near > 0 ? 0 : Math.PI);
    const lift = Math.max(0, -Math.sin(step)) * push;
    const foot = mix(near * (9 + 8 * brake), -13 + 21 * Math.cos(step), push);
    const sole = near === 1 ? 0 : -4;
    const roll = 30 * lift;
    const ankle: Point = [foot, sole - 9 - 10 * lift];
    joint(draw, [0, hip], ankle, 1, "thigh", `${kit}shin`, 25);
    draw("boot", foot - 9 * Math.sin(roll * rad), sole - 10 * lift, roll);
  };

  // The stick pivots around the upper glove. The puck follows the blade,
  // not the player's origin, right up to the instant it leaves the tape.
  const topY = hip - 2.5;
  const reachX = 54 + reach - 20 * load + push * 2 * Math.cos(phase);
  const angle = Math.asin(Math.min(1, (-1 - topY) / 67)) / rad - 44 * follow;
  const gx = mix(reachX - 67 * Math.cos(angle * rad) + follow * 18, 30, cheer);
  const gy = mix(topY - follow * 5, wing ? -96 : -106, cheer);
  const stick = mix(angle, wing ? -37 : -67, cheer) * rad;
  const top: Point = [gx, gy];
  const hand: Point = [
    mix(gx + 21 * Math.cos(stick), -23, cheer),
    mix(gy + 21 * Math.sin(stick), wing ? -84 : -105, cheer),
  ];
  const heel: Point = [gx + 67 * Math.cos(stick), gy + 67 * Math.sin(stick)];
  const blade = -43 * follow - (wing ? 79 : 104) * cheer;
  const contact: Point = [
    x + side * scale * (heel[0] + 14 * Math.cos(blade * rad)),
    y + scale * (heel[1] + 14 * Math.sin(blade * rad) - 1),
  ];
  if (paint === idle) return contact;
  const arm = (glove: Point, side: number) => {
    joint(draw, shoulder, glove, side, `${kit}arm`, `${kit}cuff`, 18.5);
  };
  draw("scrape", -4, 0, 0, 1, 1, brake);
  draw("edge", -8, -1, 0, 0.55 + brake * 0.45, 0.55 + brake * 0.45, brake);
  leg(-1);
  draw("shorts", 0, hip);
  leg(1);
  arm(top, -1);
  draw(`${kit}sweater`, 0, hip, lean);
  draw(`${kit}lid`, shoulder[0] + 6, shoulder[1] - 11, load * 10 - 9 * cheer);
  draw("shaft", ...top, stick / rad - 90);
  draw("blade", ...heel, blade);
  draw("glove", ...top, stick / rad);
  arm(hand, 1);
  draw("glove", ...hand, stick / rad);
  return contact;
}

// The first low shot meets the paddle. Recover on the near edge first
// to push toward the rebound, then slide back across the crease.
function goalie(paint: Paint, t: number, disc: Point) {
  const [x, y] = keeper(t);
  const d = brush(paint, x, y, 0.99, -1);
  const near = ease(t, 3.29, 3.55) - ease(t, 3.9, 4.37) + ease(t, 5.88, 6.23);
  const far = ease(t, 3.23, 3.52) - ease(t, 4.2, 4.78) + ease(t, 5.71, 6.11);
  const drop = (near + far) * 0.5;
  const load = pulse(t, 2.46, 3.23, 3.58) + pulse(t, 5, 5.74, 6.29);
  const challenge = pulse(t, 5.89, 6.38, 6.96);
  const look = ease(t, 6.45, 6.99);
  const hips: Point = [-10 + 6 * drop - 2 * load, -45 + 16 * drop + 4 * load];
  const lean = 25 + 5 * load - 12 * drop - 5 * look;
  const shoulder: Point = [
    hips[0] + 31 * Math.sin(lean * rad),
    hips[1] - 31 * Math.cos(lean * rad),
  ];
  const pad = (close: boolean, depth: number) => {
    const side = close ? 1 : -1;
    const angle = mix((close ? 27 : 12) + load * 6, 90, depth);
    const foot = -side * mix(19, 42, depth);
    // The inside edge stays on the sheet while the pad rolls onto its side.
    const height =
      -(close ? 0 : 3) - 7 * Math.cos(angle * rad) - 9 * Math.sin(angle * rad);
    const knee: Point = [
      foot + side * 31 * Math.sin(angle * rad),
      height - 31 * Math.cos(angle * rad),
    ];
    const dx = knee[0] - hips[0],
      dy = knee[1] - hips[1];
    d(
      "thigh",
      ...hips,
      Math.atan2(-dx, dy) / rad,
      1.2,
      Math.hypot(dx, dy) / 18,
    );
    return () => {
      d("goalieSkate", foot - side * 3, close ? 0 : -3, 0, close ? 1 : -1, 1);
      d("pad", foot, height, side * angle, side, 0.97);
    };
  };
  d("edge", -26, 0, 0, 0.8, 0.8, pulse(t, 5.34, 5.9, 6.61));
  const left = pad(false, far),
    right = pad(true, near);
  d("shorts", ...hips, 0, 1.42, 1.03);
  left();
  right();
  const grip: Point = [36 + load * 2 - 3 * drop, -40 + drop * 7];
  joint(
    d,
    [shoulder[0] + 10, shoulder[1]],
    grip,
    -1,
    "awayarm",
    "awaycuff",
    19,
  );
  d("coat", ...hips, lean);
  d("collar", shoulder[0] + 6, shoulder[1] - 1, lean * 0.35);
  // The shaft continues past the blocker, with the paddle angled in
  // across both knees and the entire blade flush against the ice.
  const stickAngle = 12 + 7 * drop;
  d(
    "paddle",
    ...grip,
    stickAngle,
    1,
    (-grip[1] - 2) / (40 * Math.cos(stickAngle * rad)),
  );
  d("goalBlade", grip[0] - (-grip[1] - 2) * Math.tan(stickAngle * rad), -0.8);
  d("blocker", ...grip, 11 + 7 * drop);
  // Open the elbow on the second slide. Sleeve and glove pivot together
  // so the catcher can't twist or drift away from the wrist.
  const elbow: Point = [
    shoulder[0] - 13 - 6 * challenge,
    shoulder[1] + 19 - 3 * challenge,
  ];
  const lift = 4 + 6 * drop + 4 * load - 16 * challenge;
  const wrist: Point = [
    elbow[0] - 16 * Math.cos(lift * rad),
    elbow[1] - 16 * Math.sin(lift * rad),
  ];
  const sleeve = (name: string, start: Point, end: Point) => {
    const dx = end[0] - start[0],
      dy = end[1] - start[1];
    d(name, ...start, Math.atan2(-dx, dy) / rad, 1.16, Math.hypot(dx, dy) / 17);
  };
  sleeve("awayarm", [shoulder[0] - 7, shoulder[1]], elbow);
  sleeve("awaycuff", elbow, wrist);
  d("trap", ...wrist, lift);
  const gaze = Math.min(
    19,
    Math.max(-8, Math.atan2(disc[1] - y + 42, Math.abs(disc[0] - x)) * 16),
  );
  const chin: Point = [shoulder[0] + 11 - 13 * look, shoulder[1] - 11];
  d("mask", ...chin, gaze - 7 * look);
  d("cage", chin[0] + 5 - 9 * look, chin[1] + 1, gaze - 7 * look);
}
const blend = (a: Point, b: Point, k: number): Point => [
  mix(a[0], b[0], k),
  mix(a[1], b[1], k),
];

const boards = (t: number) => 360 - (205 * t + 14 * t * t) * 0.72;
function breakout(paint: Paint, t: number, width: number) {
  const distance = 360 - boards(t);
  const lane = Math.min(1.87, width / 445);
  const entry = (width * 0.6 + 75) * (1 - ease(t, -0.2, 2));
  const pull = ease(t, 4.06, 5.72);
  const wing = player(
    paint,
    "home",
    lane * (42 + 9 * Math.sin(1.75 * t) - ease(t, 3.5, 5.23) * 185) - entry,
    99,
    0.84,
    1,
    {
      stride: (distance - entry) / 153 + 0.23,
      drive: 1 - 0.75 * ease(t, 4.6, 5.9),
      reach: 6 * Math.sin(t * 5),
      load: 0.4 * ease(t, 2.8, 3.35) * (1 - ease(t, 3.35, 3.63)),
    },
  );
  const step = ease(t, 2, 3.4) * (1 - ease(t, 3.4, 4.85));
  if (paint !== idle)
    player(
      paint,
      "away",
      lane * (163 - 21 * step - 189 * pull),
      123,
      1.05,
      -1,
      {
        stride: -distance / 162 + 0.6,
        drive: 0.86 - 0.61 * step - 0.45 * pull,
        brake: step,
        reach: step * 17,
        tuck: step,
      },
    );
  const lead = player(
    paint,
    "home",
    lane * (-124 + 54 * ease(t, 1, 3) + 132 * pull) - entry,
    143,
    1.23,
    1,
    {
      stride: (distance - entry) / 152.7,
      drive: 1 - 0.63 * step,
      tuck: step,
      reach: 6 * Math.sin(t * 6),
      load: 0.42 * ease(t, 1.4, 1.95) * (1 - ease(t, 1.95, 2.23)),
    },
  );
  return { lead, wing };
}
function rush(paint: Paint, t: number, width: number) {
  const d = brush(paint);
  d("side", boards(t), 0);
  const { lead, wing } = breakout(paint, t, width);
  const flight = (from: number, until: number, reverse: boolean) => {
    const a = breakout(idle, from, width);
    const b = breakout(idle, until, width);
    return blend(
      reverse ? a.wing : a.lead,
      reverse ? b.lead : b.wing,
      (t - from) / (until - from),
    );
  };
  let disc = lead;
  if (t >= 2 && t < 2.39) disc = flight(2, 2.39, false);
  else if (t >= 2.39 && t < 3.42) disc = wing;
  else if (t >= 3.42 && t < 3.82) disc = flight(3.42, 3.82, true);
  d("biscuit", ...disc, 0, 1.18);
}

function fresh(paint: Paint, t: number, width: number) {
  const d = brush(paint);
  const sweep = ease(t, 0.38, 4.64);
  const camera = sweep * 174;
  const x = (width * 0.5 - 102) * (1.98 * sweep - 0.99);
  d("side", 84 - camera, 0);
  d("snow", -900 - camera, 0);
  d("clean", x - 131 * 0.82, 0);
  const rig = brush(paint, x, 121, 0.82);
  const lift = 1 - ease(t, 0.04, 0.53) + ease(t, 4.38, 4.9);
  rig("sledge", -130, -9 * lift, 5 * lift);
  rig("chassis", 0, -16);
  rig("driver", -76, -73);
  rig(
    "cap",
    -76,
    -105,
    8 - 10 * ease(t, 0.25, 1.15) + 10 * ease(t, 4.37, 4.87),
  );
  for (const dx of [-77, 66])
    rig("wheel", dx, -16, (x + camera) / (0.82 * 16) / rad);
}

const save = 3.58,
  collect = 4.1,
  release = 5.02,
  receive = 5.45,
  shot = 6.06,
  impact = 6.42;
const pulse = (t: number, a: number, b: number, c: number) =>
  ease(t, a, b) * (1 - ease(t, b, c));
function winger(paint: Paint, t: number) {
  const x = track(
    t,
    [-0.5, 52],
    [0.8, 618],
    [2, 926],
    [3.4, 1056],
    [4.4, 1100],
    [5.5, 1132],
    [8.45, 1171],
  );
  return player(
    paint,
    "home",
    x,
    252 - 13 * ease(t, 3.5, 5) + 3 * ease(t, 6, 8.4),
    0.9,
    1,
    {
      stride: x / 167,
      drive: 1 - ease(t, 2.7, 4.12),
      brake: pulse(t, 3.65, 4.1, 4.7),
      reach: 10 * pulse(t, 3.85, collect, 4.6),
      load: 0.68 * pulse(t, 4.4, 4.83, release),
      follow: 0.47 * pulse(t, release, 5.22, 5.8),
      cheer: ease(t, 6.81, 7.49),
      wing: true,
    },
  );
}
function forward(paint: Paint, t: number) {
  const x = track(
    t,
    [-0.5, 6],
    [0.8, 458],
    [2.05, 804],
    [3.2, 1012],
    [4.45, 1060],
    [5.6, 1105],
    [6.52, 1162],
    [8.45, 1232],
  );
  return player(
    paint,
    "home",
    x,
    track(
      t,
      [0, 351],
      [2, 367],
      [3.2, 334],
      [4.55, 377],
      [5.65, 363],
      [6.6, 347],
      [8.45, 364],
    ),
    1.12,
    1,
    {
      stride: x / 184 + 0.2,
      drive: 1 - ease(t, 2.48, 3.68) + 0.65 * pulse(t, 4.3, 5.18, 5.87),
      brake: pulse(t, 3.48, 3.98, 4.5) + pulse(t, 6.12, 6.56, 7.26),
      load: pulse(t, 2.7, 3.08, 3.21) + pulse(t, 5.45, 5.91, shot),
      follow:
        0.6 * pulse(t, 3.21, 3.45, 3.94) + 0.66 * pulse(t, shot, 6.32, 6.78),
      cheer: ease(t, 6.65, 7.41),
    },
  );
}
function keeper(t: number): Point {
  return [
    track(
      t,
      [0, 1310],
      [2.1, 1293],
      [save, 1268],
      [4.18, 1277],
      [5.03, 1285],
      [6.42, 1290],
      [8.45, 1303],
    ),
    track(
      t,
      [0, 303],
      [2, 310],
      [save, 315],
      [4.18, 305],
      [5.05, 274],
      [5.82, 281],
      [6.35, 293],
      [6.97, 334],
      [8.45, 331],
    ),
  ];
}
// Use the actual releases and catches, including weight transfer, at either
// end of every flight. Each free puck travels independently of either skater.
function puck(t: number, carrier: Point, wing: Point): Point {
  if (t < 3.21) return carrier;
  if (t < collect) {
    const [x, y] = keeper(save);
    const pad: Point = [x - 24, y - 3];
    if (t < save)
      return blend(forward(idle, 3.21), pad, (t - 3.21) / (save - 3.21));
    return blend(pad, winger(idle, collect), (t - save) / (collect - save));
  }
  if (t < release) return wing;
  if (t < receive)
    return blend(
      winger(idle, release),
      forward(idle, receive),
      (t - release) / (receive - release),
    );
  if (t < shot) return carrier;
  // The second shot stays low on the open near side of the slide.
  const strike: Point = [1411, 307];
  if (t < impact) {
    const f = (t - shot) / (impact - shot);
    const [x, y] = blend(forward(idle, shot), strike, f);
    return [x, y - 5 * 4 * f * (1 - f)];
  }
  const drop = unit((t - impact) / 0.34);
  return [
    1411 - 11 * drop,
    307 + 13 * drop * drop - 3 * pulse(t, 6.76, 6.86, 7.03),
  ];
}

function arena(paint: Paint, t: number) {
  const d = brush(paint);
  d("rafters", 0, 0);
  for (const x of [56, 349, 642, 935, 1228, 1521, 1814]) {
    d("lamp", x, 0);
    d(
      "lit",
      x,
      0,
      0,
      1,
      1,
      ease(t, -1 + Math.abs(x - 642) / 1550, -0.8 + Math.abs(x - 642) / 1550),
    );
  }
  d("sheet", 0, 0, 0, 1, 1, 0.14 + 0.86 * ease(t, -0.85, -0.06));
  d("signal", 1418, 168);
  d("goal", 1418, 168, 0, 1, 1, ease(t, impact, impact + 0.13));
  d(
    "net",
    1380,
    324,
    0,
    1 + 0.19 * pulse(t, impact, impact + 0.095, impact + 0.24),
    1,
  );
  d("farPost", 1380, 324);
  const wing = winger(paint, t);
  const back = track(
    t,
    [0, 847],
    [2, 1090],
    [3.3, 1152],
    [4.56, 1211],
    [5.59, 1055],
    [6.36, 1049],
    [8.45, 1114],
  );
  player(paint, "away", back, 243 + 31 * ease(t, 4.74, 5.32), 0.89, -1, {
    stride: -back / 178,
    drive: 0.85 * (1 - ease(t, 2.8, 4)) + 0.88 * pulse(t, 4.46, 5.19, 5.95),
    brake: pulse(t, 4.2, 4.56, 4.98) + pulse(t, 5.52, 5.75, 6.13),
    reach: 13 * pulse(t, 4.08, 4.31, 4.85),
    tuck: ease(t, 6.5, 7.9),
  });
  const disc = puck(t, forward(idle, t), wing);
  goalie(paint, t, disc);
  const chase = track(
    t,
    [-0.3, -222],
    [1.33, 478],
    [2.3, 742],
    [3.6, 914],
    [5.5, 969],
    [8.45, 1112],
  );
  player(paint, "away", chase, 359 + 18 * ease(t, 3.35, 5.3), 1.12, 1, {
    stride: chase / 187 + 0.39,
    drive: 0.9 - 0.9 * ease(t, 2.77, 4.47) + 0.63 * pulse(t, 4.78, 5.82, 7.01),
    reach: 12 * pulse(t, 3, 3.79, 4.57),
    brake: pulse(t, 6.41, 7, 7.52),
    tuck: ease(t, 6.4, 7.8),
  });
  forward(paint, t);
  d("biscuit", ...disc, 0, 1.2);
  d("post", 1380, 324);
}

// The camera leads the rush, then holds the near post and the whole lamp
// inside even the narrowest crop. Reframing never changes the play clock.
export function frame(name: Play, time: number, aspect: number, paint: Paint) {
  if (name === "rink") {
    const t = time - lights;
    const h = 400 - 55 * ease(t, 1.15, 5.5);
    const w = Math.min(2050, Math.max(428, aspect * h));
    const x = track(
      t,
      [0, 365],
      [1, 642],
      [2, 910],
      [3.43, 1132],
      [5.02, 1204],
      [6.52, 1261],
    );
    arena(paint, t);
    return `${x - w / 2} ${423 - h} ${w} ${h}`;
  }
  const w = Math.min(1700, Math.max(333, aspect * 150));
  if (name === "skate") rush(paint, time, w);
  else fresh(paint, time, w);
  return `${-w / 2} 0 ${w} 150`;
}
