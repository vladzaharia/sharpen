import { keeper } from "./crease.ts";
import {
  type Brush,
  blend,
  brush,
  ease,
  fixed,
  mix,
  type Paint,
  type Point,
  rad,
  skate,
  track,
  unit,
} from "./skater.ts";

export type { Paint } from "./skater.ts";
export type Play = "skate" | "rink" | "zam";
export const duration = { skate: 5.9, rink: 9.55, zam: 4.9 };
const idle = () => {};
export const lights = 1.1;
export const puckIn = 3.15;

function sidePass(t: number, width: number, paint: Paint) {
  // Track the operator from the boards. Keep the cab and flood bar in the
  // shot on a phone by following more of the wheel travel.
  const room = unit((width - 410) / 765);
  const travel = track(
    t,
    [-0.45, -51],
    [0, 0],
    [0.55, 84],
    [1.4, 341],
    [1.8, 464],
  );
  const scale = Math.min(1, width / 410);
  const x = scale * (-7 - 345 * room + travel * (0.121 + 0.11 * room));
  const p = brush(paint);
  p("boards", x - travel * scale * 0.69);
  p("scars", x - travel * scale);
  p("zone", x + (324 - travel) * scale);
  const rig = brush(paint, x, 155 * (1 - scale), scale);
  // Pivot about the rear hitch. The trail starts where the blade touches
  // down, 84 units into the pass.
  const drop = ease(t, 0.13, 0.55);
  const angle = (13 + 25 * drop) * rad;
  const blade = -104 - 49 * Math.cos(angle);
  const y = 112 + 49 * Math.sin(angle);
  rig("polish", blade - 18, 0, 0, Math.max(0, travel - 84), 1);
  rig("hitch", blade, y, -angle / rad);
  rig("floodBar", blade, y + 13);
  rig("tank");
  rig("operator", -88, 34, 10 * Math.sin(drop * Math.PI));
  rig("glint", -24 + 8 * ((t * 2.2) % 1), 25);
  for (const dx of [-67, 103]) rig("rim", dx, 129, travel / 26 / rad);
}

function conditioner(t: number, width: number, paint: Paint) {
  const p = brush(paint);
  // The conditioner traces an S-cut. The body points along the wheelbase
  // and the front axle steers into the next tangent, ahead of the blade.
  const room = unit((width - 360) / 720);
  const x = track(
    t,
    [1.4, -272 - 232 * room],
    [2.73, -71],
    [3.75, 72],
    [4.9, 252 + 174 * room],
  );
  const center = mix(-59, -65, room) + x * (0.4 + 0.35 * room);
  const y = (u: number) => 132 - 84 * ease(u, -165, 150);
  const a = -Math.atan2(y(x) - y(x + 99), 99) / rad;
  const steering = Math.atan2(y(x + 127) - y(x + 90), 37) / rad - a;
  const scroll = center - x;
  p("scraped", scroll, 0);
  // A short allowance for arc length. The joint is under the conditioner.
  const arc = 13 * ease(x, -165, 150);
  paint("wet", `translate(${fixed(scroll)} 0)`, 1, fixed(x + 1800 + arc));
  p("stripe", scroll, 0, 0, 1, 1, 0.78);
  const axle = (dx: number, dy: number, turn: number) => {
    p(
      "tire",
      center + dx * Math.cos(a * rad) - dy * Math.sin(a * rad),
      y(x) + dx * Math.sin(a * rad) + dy * Math.cos(a * rad),
      a + turn,
    );
  };
  for (const side of [-1, 1]) {
    axle(32, side * 27, 0);
    axle(105, side * 28, steering);
  }
  p("body", center, y(x), a);
  p(
    "beacon",
    center + 51 * Math.cos(a * rad) + 22 * Math.sin(a * rad),
    y(x) + 51 * Math.sin(a * rad) - 22 * Math.cos(a * rad),
    t * 460,
  );
}

// Shot boundaries drive the camera and the player's preload from one list.
type Shot = (time: number, width: number, paint: Paint) => void;
const room = (width: number) => unit((width - 346) / 474);
export const shots: Record<Play, [number, Shot][]> = {
  zam: [
    [0, sidePass],
    [1.4, conditioner],
  ],
  skate: [
    [0, (t, _, paint) => bladeRace(t, brush(paint))],
    [1.6, rush],
  ],
  rink: [
    [0, (t, _, paint) => lightsUp(t, brush(paint))],
    [lights, (t, w, paint) => attempt(t, room(w), paint)],
    [3.37, (t, w, paint) => rebound(t, room(w), paint)],
    [5.26, (t, w, paint) => returnPass(t, room(w), brush(paint))],
    [7.89, (t, w, paint) => meet(t, room(w), brush(paint))],
  ],
};
export function lens(name: Play, t: number) {
  return Math.max(
    0,
    shots[name].findLastIndex(([at]) => t >= at),
  );
}
export function frame(name: Play, time: number, aspect: number, paint: Paint) {
  const h = name === "rink" ? 280 : 180;
  const width = h * Math.max(1, aspect);
  const shot = shots[name][lens(name, time)];
  shot?.[1](time, width, paint);
  return `${fixed(-width / 2)} 0 ${fixed(width)} ${h}`;
}

// Read the poke at skate height before cutting to the two open lanes.
// The blade moves around the puck first, then the puck crosses the stick.
function bladeRace(t: number, p: Brush) {
  p("closeIce", 242 - 369 * t, 0);
  p("raceLine", 390 - 590 * t, 0);
  for (const near of [false, true]) {
    const phase = t * 7.45 + (near ? 0 : Math.PI);
    const lift = Math.max(0, -Math.sin(phase));
    const roll = 32 * lift;
    const edge = Math.cos(phase) * 48;
    const x = (near ? -186 : -146) + edge;
    const y = (near ? 139 : 113) - lift * 31;
    p("skateEdge", x, y, roll, near ? 1 : 0.72);
    p("cutIce", x - 33, y, 0, 1.8 * lift, 1.25 * lift, lift > 0 ? 1 : 0);
  }
  const curl = track(t, [0, 0], [0.52, 0.26], [0.98, 1], [1.52, 0.34]);
  const reach = track(t, [0, 0], [0.36, 0.13], [1.08, 1], [1.52, 0.16]);
  const bladeX = 45 - 72 * curl + 96 * ease(t, 0.99, 1.59);
  const bladeY = 137 + 21 * curl;
  p("checkBlade", 266 - 190 * reach, 114 + 14 * reach, 2 - 13 * reach);
  p("iceBlade", bladeX - 79, bladeY, 1 + 6 * curl);
  p("disc", bladeX, bladeY - 1, 0, 3.12);
}

function rush(t: number, width: number, paint: Paint) {
  const p = brush(paint);
  const room = unit((width - 354) / 810);
  const pass = 2.79;
  const take = 3.56;
  const drive = track(
    t,
    [0.76, -180],
    [1.6, 0],
    [3.92, 531],
    [5.9, 856],
    [6.92, 1014],
  );
  p("lane", 316 - drive, 32, -6);
  p("rail", 0, 171);
  const carrier = (time: number, draw: Paint) => {
    const x = track(
      time,
      [1.4, -77 - 229 * room],
      [2.76, -59 - 123 * room],
      [3.88, -97 - 146 * room],
      [5.9, -126 - 219 * room],
    );
    return skate(draw, 7, x, 84, 0.73, 1, {
      stride: time * 1.3,
      drive: 0.81 - 0.48 * ease(time, 2.4, pass) + 0.4 * ease(time, 3.05, 3.8),
      load: track(time, [2.1, 0], [2.64, 0.55], [pass, 0]),
      reach: track(time, [2.64, 0], [pass, 0.84], [3.16, 0.05]),
      finish: track(time, [pass, 0], [2.97, 0.53], [3.52, 0]),
    });
  };
  const wing = (time: number, draw: Paint) => {
    const x = track(
      time,
      [1.1, -139 - 386 * room],
      [2.85, -109 - 220 * room],
      [take, -24 - 55 * room],
      [4.88, 50 + 119 * room],
      [5.9, 87 + 242 * room],
    );
    return skate(draw, 88, x, 158 + 3 * Math.sin(time * 3), 1.07, 1, {
      stride: time * 1.54 + 0.33,
      drive: 0.91,
      reach: track(time, [3.2, 0], [take, 0.75], [3.81, 0.2], [4.44, 0]),
      low: 0.61,
    });
  };
  const held = carrier(t, paint);
  const defenderX = track(
    t,
    [1.47, 143 + 275 * room],
    [3.35, 104 - 76 * room],
    [4.35, -4 - 63 * room],
    [5.9, 7 - 41 * room],
  );
  skate(paint, 8, defenderX, 106 - 9 * ease(t, 3.57, 4.68), 0.89, -1, {
    stride: t * 1.37,
    drive: 0.5 - 0.4 * ease(t, 3.1, 3.74),
    reach: track(t, [2.94, 0], [3.45, 1], [4.13, 0.3]),
    low: ease(t, 3, 3.66),
    brake: track(t, [3.75, 0], [4.34, 1], [4.69, 0]),
  });
  const clean = wing(t, paint);
  const before = t <= pass;
  const between = !before && t < take;
  const u = unit((t - pass) / (take - pass));
  const onTape = before
    ? held
    : between
      ? blend(carrier(pass, idle), wing(take, idle), u)
      : clean;
  p(
    "saucer",
    onTape[0] + 3,
    onTape[1] + 2 - Math.sin(u * Math.PI) * 8,
    12 * Math.sin(u * Math.PI),
    0.97 + u * 0.32,
  );
}

function lightsUp(t: number, p: Brush) {
  const tilt = track(t, [0, 129], [0.21, 125], [0.62, 58], [1.26, -78]);
  p("truss", 0, tilt);
  for (let row = 0; row < 3; row++) {
    const scale = 1.59 - 0.28 * row;
    for (let col = -4; col <= 4; col++) {
      const x = col * 87 * scale,
        y = tilt - 34 + row * 96;
      p("lamps", x, y, 0, scale);
      const start = 0.09 + row * 0.17 + Math.abs(col) * 0.07;
      p("glow", x, y, 0, scale, scale, ease(t, start, start + 0.09));
    }
  }
}

function attempt(t: number, room: number, paint: Paint) {
  const p = brush(paint);

  p("sideline", 519 - 248 * t, 0, -3);
  const defender = track(
    t,
    [1, 218 + room * 287],
    [2, 132 + 154 * room],
    [2.81, 101 + 130 * room],
    [3.57, 169 + 145 * room],
  );
  skate(paint, 8, defender, 169, 1.28, -1, {
    stride: t * 1.4,
    drive: 0.55,
    reach: ease(t, 2.45, 3.14),
    low: ease(t, 2.19, 2.9),
    brake: track(t, [2.58, 0], [2.91, 0.95], [3.42, 0]),
  });
  const shooter = (u: number, draw: Paint) => {
    const x = track(
      u,
      [1, -64 - 142 * room],
      [2, -65 - 67 * room],
      [2.89, -76 - 56 * room],
      [3.42, -69 - 46 * room],
    );
    return skate(draw, 88, x, 252, 2.13, 1, {
      stride: u * 1.47,
      drive: 0.77 - 0.68 * ease(u, 2, 2.77),
      low: 0.34,
      load: track(u, [2.3, 0], [2.98, 1], [puckIn, 0]),
      reach: track(u, [2.82, 0], [puckIn, 0.75], [3.43, 0.24]),
      finish: ease(u, puckIn, 3.42),
      glance: -12 * ease(u, 2, 2.68),
    });
  };
  const held = shooter(t, paint);
  const pos =
    t < puckIn
      ? held
      : blend(
          shooter(puckIn, idle),
          [391 + 258 * room, 194],
          unit((t - puckIn) / 0.24),
        );
  p("disc", pos[0] + 6, pos[1] + 5, 0, 3.14);
}

function rebound(t: number, room: number, paint: Paint) {
  const p = brush(paint);
  // Recover from the first shot on the far skate and track the weak side.
  const fall = ease(t, 3.42, 3.86);
  const look = track(
    t,
    [3.34, -0.38],
    [4.16, -1],
    [4.78, -0.75],
    [5.32, -0.41],
  );
  const push = track(
    t,
    [3.34, -0.25],
    [3.72, -0.69],
    [4.1, -0.34],
    [4.67, 0.11],
    [5.33, 0.23],
  );
  const x = track(
    t,
    [3.24, 42],
    [3.48, 29],
    [3.86, -31],
    [4.19, -74],
    [5.32, -79],
  );
  const y = 251;
  const truck = -x * (0.67 - 0.33 * room);
  p("posts", truck - 262.4, -67, 0, 0.82);
  const visitor: Paint = (id, m, o) => paint(`v${id}`, m, o);
  keeper(visitor, x + truck, y, 1.03, {
    left: fall,
    right: ease(t, 3.38, 3.74) - ease(t, 4.39, 5.29),
    push,
    look,
    load: 0.53 - 0.48 * fall,
    glove: fall * 0.65,
  });
  const hit = 3.86;
  const enter = unit((t - 3.31) / (hit - 3.31));
  const out = unit((t - hit) / 0.88);
  const puckX =
    t < hit
      ? mix(-184 - room * 106, -116, enter)
      : mix(-116, -322 - room * 184, out);
  const puckY =
    t < hit
      ? mix(292, 235, enter)
      : mix(235, 321, out) - 22 * Math.sin(out * Math.PI);
  p(
    "disc",
    puckX + truck,
    puckY,
    -11 * Math.sin(out * Math.PI * 2),
    2.36 - 0.55 * enter + 0.94 * out,
  );
}

function overheadSkater(
  p: Brush,
  n: number,
  x: number,
  y: number,
  hand: number,
  t: number,
): Point {
  const side = n === 7 ? 1 : -1;
  const aim = -62 + hand * 0.26;
  const a = aim * rad;
  const stamp: Brush = (id, dx = 0, dy = 0, angle = 0, sx = 1, sy = sx) => {
    p(
      id,
      x + side * (dx * Math.cos(a) - dy * Math.sin(a)),
      y + dx * Math.sin(a) + dy * Math.cos(a),
      side * (aim + angle),
      side * sx,
      sy,
    );
  };
  const phase = Math.sin(t * 7 + side);
  for (const foot of [-1, 1]) {
    const swing = foot * phase;
    stamp("thigh", -9, foot * 9, 90 - 17 * swing, 0.8, 1.06);
    stamp("darksock", -28, foot * (14 + 5 * swing), 89 - 14 * swing, 0.8, 0.77);
    stamp("boot", -46, foot * (19 + 5 * swing), 9 * swing, 0.83, 0.76);
  }
  stamp("overhead", 0, 0);
  stamp(`n${n}`, 0, 0, 88, side * 0.9, 0.93);
  stamp("lid", 22, 0);
  stamp("darkarm", -4, 19, 15, 0.93);
  const swing = hand * 0.64 * rad;
  const shaft = (u: number, v: number): Point => [
    -10 + (u + 10) * Math.cos(swing) - (v - 29) * Math.sin(swing),
    29 + (u + 10) * Math.sin(swing) + (v - 29) * Math.cos(swing),
  ];
  const glove = shaft(30, 34);
  stamp("darkarm", 7, -18, -110, 0.9);
  const dx = glove[0] - 23,
    dy = glove[1] + 11;
  stamp(
    "darksleeve",
    23,
    -11,
    -Math.atan2(dx, dy) / rad,
    0.91,
    Math.hypot(dx, dy) / 19,
  );
  stamp("upperStick", ...shaft(0, 0), hand * 0.64);
  stamp("glove", -10, 29, 6, 0.94);
  stamp("glove", ...glove, 5, 0.94);
  const [toe, heel] = shaft(58, 25);
  return [
    x + side * (toe * Math.cos(a) - heel * Math.sin(a)),
    y + toe * Math.sin(a) + heel * Math.cos(a),
  ];
}

function returnPass(t: number, room: number, p: Brush) {
  const release = 6.01,
    receive = 6.72,
    finish = 7.11,
    red = 7.49;
  const pos = (n: number, u: number, stamp: Brush) => {
    const pass = n === 7;
    const sweep = pass
      ? track(u, [5.2, 4], [5.8, -11], [release, 21], [6.27, 40], [6.86, 1])
      : track(
          u,
          [5.3, 0],
          [receive, -5],
          [6.94, 2],
          [finish, -34],
          [7.34, -56],
        );
    const drift = pass
      ? track(u, [5.04, 20], [5.58, 4], [6.08, 0], [7.28, 4])
      : track(u, [5.17, 31], [6.64, 0], [7.01, 0], [7.89, -10]);
    return overheadSkater(
      stamp,
      n,
      (pass ? -1 : 1) * (117 + room * 79),
      213 + drift,
      sweep,
      u,
    );
  };
  p("roof");
  const from = pos(7, t, p);
  const to = pos(88, t, p);
  const center = track(
    t,
    [5.24, -64],
    [6.09, -71],
    [6.76, -43],
    [7.49, -18],
    [7.88, -16],
  );
  const drop = ease(t, 6.69, 7.23);
  const tilt = track(t, [5.24, 16], [6, 35], [6.98, -17], [7.66, -37]);
  p("creasePad", center - 12, 118, 75 + 15 * drop);
  p("creasePad", center + 12, 118, -22 - 68 * drop);
  p("creaseMask", center, 121, tilt);
  p("creaseStick", center, 137, tilt * 0.48);
  p("creaseCuff", center - 41, 144, tilt * 0.65);
  p("vtrapper", center + 19, 137, 31, 0.51);
  const point =
    t < release
      ? from
      : t < receive
        ? blend(
            pos(7, release, idle),
            pos(88, receive, idle),
            (t - release) / (receive - release),
          )
        : t < finish
          ? to
          : t < red
            ? blend(
                pos(88, finish, idle),
                [71, 78],
                (t - finish) / (red - finish),
              )
            : ([
                track(t, [red, 71], [7.68, 49], [7.88, 55]),
                track(t, [red, 78], [7.68, 37], [7.88, 50]),
              ] as Point);
  p("topDisc", ...point);
  p("roofNet");
  p("redLight", 0, 1, 0, 1, 1, ease(t, red, red + 0.04));
}

function meet(t: number, room: number, p: Brush) {
  p("glass");
  p("goalBox", 0, 58);
  p("goal", 0, 58);
  p("flash", 0, 58, 0, 1, 1, 1 - ease(t, 8.2, 8.53));
  const meet = 8.78;
  const approach = track(
    t,
    [7.7, 166 + 154 * room],
    [8.47, 101 + 13 * room],
    [meet, 76],
    [9.1, 68],
    [9.55, 73],
  );
  const jump = track(t, [8, 0], [8.32, 5], [meet, -12], [9.19, 2], [9.55, -2]);
  const clap = track(
    t,
    [7.78, 163 + 129 * room],
    [8.35, 69],
    [meet, 22],
    [8.95, 26],
    [9.55, 23],
  );
  const high = track(
    t,
    [7.78, 294],
    [8.4, 204],
    [meet, 181],
    [8.95, 190],
    [9.55, 207],
  );
  for (const side of [1, -1]) {
    const x = -approach * side;
    const y = 131 + jump + (side < 0 ? 6 : 0);
    p(
      "raisedStick",
      x - 48 * side,
      40,
      side * (6 - 2 * ease(t, 8.16, meet)),
      side,
      1,
    );
    p("sweaterBack", x - 9 * side, y + 43, side * 6, side, 1);
    p(side > 0 ? "n7" : "n88", x - 24 * side, y + 108, side * 4, 3.2);
    p("fist", x - 61 * side, 201, side * 9, side * 0.76, 0.76);
    if (side < 0) p("braid", x + 9, y + 1, 17 + 1.1 * jump, -2.6, 2.6);
    p(
      side > 0 ? "sam" : "moe",
      x,
      y,
      side * (4 + 5 * ease(t, 8.85, 9.37)),
      side,
      1,
    );
  }
  for (const side of [1, -1]) {
    const dx = (approach - 35 - clap) * side;
    const dy = high - 247 - jump;
    p(
      "darksleeve",
      -(approach - 35) * side,
      247 + jump,
      -Math.atan2(dx, dy) / rad,
      2.75,
      Math.hypot(dx, dy) / 20,
    );
    p("fist", -side * clap, high + side * 4, side * -22, side, 1);
  }
}
