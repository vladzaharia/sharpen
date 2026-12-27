import { stitching } from "./alternate-gear-shapes.mjs";
import {
  loft,
  mix,
  pad,
  ring,
  round,
  samples,
  sweep,
} from "./gear-geometry.mjs";
import { glove } from "./gear-glove.mjs";

// A flexible wrist cup behind three independent pieces of outer protection.
// The overlapping leaves end short of the inside wrist to allow flexion.
function cuff(put) {
  const point = (a, t, r = 0) => {
    const x = round(Math.sin(a), 0.79),
      y = -round(Math.cos(a), 0.79);
    const slope = 6 * x + 3 * Math.sin(2 * a);
    return [
      (82 - 19 * t + r) * x + 10 * t,
      (89 - 19 * t + r) * y,
      mix(-156, -86, t) + slope + 6 * t * Math.cos(a),
    ];
  };
  const section = (t, r, c = 1) => ring(36, (a) => [...point(a, t, r), c]);
  const welt = section(0.07, 2);
  put(
    "vinyl",
    loft([
      section(0.04, -12, 0.44),
      section(0.01, -4, 0.66),
      section(0.02, 0),
      welt,
    ]),
  );
  put(
    "weave",
    loft([
      welt,
      section(0.46, 1),
      section(0.92, 2),
      section(1, -1, 0.68),
      section(1, -16, 0.52),
      section(0.68, -20, 0.31),
      section(0.3, -24, 0.22),
      section(0.04, -12, 0.44),
    ]),
  );
  put("trim", loft([section(0.11, 2.2), section(0.19, 2.4)]));
  const panel = (from, to, n, sag) => {
    const layer = (t, d, c = 1) =>
      samples(n + 1, (i) => {
        const u = i / n;
        const a = mix(from, to, u);
        const arch = Math.sin(Math.PI * u);
        const drop = t * (0.77 + sag * arch) + 0.02 * (1 - arch);
        return [...point(a, drop, d + 2 * arch), c];
      });
    const hem = layer(0.15, 5);
    put(
      "team",
      loft(
        [
          layer(0.018, -3, 0.51),
          layer(0.025, 2, 0.87),
          layer(0.063, 4.9),
          hem,
          layer(0.67, 9),
          layer(0.91, 8),
          layer(0.98, 5),
          layer(1, -2, 0.6),
        ],
        false,
      ),
    );
    put("stripe", loft([layer(0.16, 6), layer(0.275, 7.4)], false));
    put("trim", loft([layer(0.28, 7.5), layer(0.34, 8)], false));
    const piping = layer(0.935, 7.9).map((p) => p.slice(0, 3));
    put("vinyl", sweep(piping, 1.72, 6));
    stitching(
      put,
      layer(0.83, 9.8).map((p) => p.slice(0, 3)),
      6.5,
      0.71,
      "leather",
    );
    for (const index of [0, n]) {
      const rope = [0.06, 0.26, 0.67, 0.91, 1].map((t, i) =>
        layer(t, [4, 6, 9, 8, 0][i])[index].slice(0, 3),
      );
      const back = rope.map(([x, y, z]) => [x * 0.87, y * 0.87, z]);
      put("team", loft(index ? [back, rope] : [rope, back], false));
      put("weave", sweep(rope, 1.94, 6));
    }
  };
  panel(-0.58, 0.52, 10, 0.05);
  panel(0.535, 2.63, 22, 0.29);
  panel(2.645, 4.04, 13, 0.11);
  const lower = section(0.949, 4.3);
  put(
    "team",
    loft([
      section(0.84, 0.7, 0.73),
      section(0.9, 4),
      lower,
      section(0.99, -3, 0.71),
    ]),
  );
  // Small reinforced palm gusset and flexible fabric reveal.
  for (const t of [0.34, 0.46, 0.58]) {
    const arc = samples(11, (i) => point(mix(4.17, 5.47, i / 10), t, 2));
    put("vinyl", sweep(arc, 2.35, 7, [0, 0, 1], 2.1, 0.81));
  }
  put("weave", pad([-62, -47, -141], [-64, -44, -101], 13, 7, [0, 1, 0], 12));
}

// The offset stays attached to the padding even as the finger curls.
function fingerPad(put, path, part) {
  const sides = 16;
  const g = sweep(path, 14.3, sides, [0, 1, 0], 15.8, 0.54, true);
  const p = g.attributes.position;
  for (const j of [10, 14]) {
    const edge = path.map((v, i) => {
      const k = i * sides + j;
      return [p.getX(k), p.getY(k), p.getZ(k)].map((x, d) =>
        mix(v[d], 1000 * x, 1.035),
      );
    });
    put("weave", sweep(edge, 1.09, 5));
    if (j === 14 && part === 1) stitching(put, edge, 6.5, 0.95, "trim");
  }
  put("team", g);
}

function roll(put, rows, i) {
  for (const k of [2, 6]) {
    const seam = rows.map((row) => row[k].slice(0, 3));
    put("weave", sweep(seam, 1.36, 6));
    const thread = rows.map((row) => [row[k][0] + 1.45, row[k][1], row[k][2]]);
    stitching(put, thread, 7, 0.68, i === 2 ? "stripe" : "leather");
  }
  if (i === 2) {
    put(
      "trim",
      loft(
        rows.map((row) =>
          [5, 6].map((k) => [row[k][0] + 1.4, row[k][1], row[k][2]]),
        ),
        false,
      ),
    );
  }
}

function thumb(put) {
  const seam = [
    [-52, 49, -70],
    [-67, 50, -55],
    [-71, 50, -39],
    [-70, 51, -25],
  ];
  put(
    "trim",
    sweep(
      seam.map(([x, y, z]) => [x, y + 7, z]),
      1.48,
      6,
    ),
  );
  stitching(
    put,
    seam.map(([x, y, z]) => [x + 1, y - 8, z]),
    6.2,
    0.93,
    "weave",
  );
  const line = [
    [-51, 58, -12],
    [-56, 47, 8],
    [-56, 28, 19],
    [-50, 13, 27],
    [-44, 6, 29],
  ];
  put("vinyl", sweep(line, 2.35, 7));
  const palm = [
    [-35, -32, -66],
    [-40, -33, -40],
    [-42, -32, -22],
  ];
  stitching(put, palm, 6.2, 0.84, "leather");
}

function blocker(put) {
  const plate = (mat, g) => put(mat, g.rotateZ(0.93).rotateY(Math.PI / 4));
  for (const s of [-1, 1]) {
    const flat = [
      [87, -137, 107],
      [92, -119, 108],
      [92, 79, 108],
      [92, 109, 108],
      [92, 139, 114],
      [92, 161, 124],
      [92, 186, 137],
      [87, 195, 138],
    ];
    const seam = flat.map(([x, y, z]) => [x * s, y, z]);
    plate("team", sweep(seam, 2.07, 7));
    stitching(
      plate,
      seam.map(([x, y, z]) => [x - 5 * s, y, z + 0.8]),
      8,
      0.85,
      "vinyl",
    );
    const binding = flat.map(([x, y, z]) => [x * s + 9 * s, y, z - 19]);
    plate("white", sweep(binding, 3.9, 8));
  }
  const lip = [
    [-91, 193, 137],
    [-82, 199, 139],
    [-39, 200, 140],
    [39, 200, 140],
    [82, 199, 139],
    [91, 193, 137],
  ];
  plate("team", sweep(lip, 2.5, 8));
  const tabs = [
    [69, 84, 35],
    [81, 101, 41],
    [84, 94, 66],
    [81, 69, 69],
  ];
  plate("vinyl", sweep(tabs, 10, 9, [0, 1, 0], 4, 0.63, true));
}

function catcher(put) {
  const rim = [
    [-109, -58, 5],
    [-117, -36, 32],
    [-132, 32, 53],
    [-121, 87, 61],
    [-102, 128, 64],
    [-68, 165, 61],
    [-23, 193, 48],
    [22, 196, 44],
    [72, 178, 48],
    [119, 139, 53],
    [151, 86, 53],
    [158, 35, 49],
    [140, -5, 32],
    [107, -43, 25],
    [93, -67, 1],
  ];
  put(
    "team",
    sweep(
      rim.map(([x, y, z]) => [x, y, z + 7]),
      3.2,
      8,
    ),
  );
  stitching(
    put,
    rim.map(([x, y, z]) => [x, y, z + 10]),
    8,
    1.04,
    "vinyl",
  );
  for (let i = 0; i < rim.length - 1; i++) {
    const [x0, y0, z0] = rim[i],
      [x1, y1, z1] = rim[i + 1];
    const k = Math.max(1, Math.round(Math.hypot(x1 - x0, y1 - y0) / 22));
    for (let j = 0; j < k; j++) {
      const t = (j + 0.5) / k,
        x = mix(x0, x1, t),
        y = mix(y0, y1, t),
        z = mix(z0, z1, t);
      const l = Math.hypot(x1 - x0, y1 - y0);
      const path = samples(6, (index) => {
        const a = (index * Math.PI) / 5;
        return [
          x + ((10 * (y1 - y0)) / l) * Math.cos(a),
          y - ((10 * (x1 - x0)) / l) * Math.cos(a),
          z + 12 * Math.sin(a),
        ];
      });
      put("white", sweep(path, 1.84, 5));
    }
  }
  for (const x of [55, 73, 92]) {
    put(
      "leather",
      sweep(
        [
          [x, -5, -79],
          [x + 19, 26, -73],
          [x + 32, 64, -56],
        ],
        1.5,
        7,
      ),
    );
  }
  put(
    "trim",
    sweep(
      [
        [-101, -113, 8],
        [-89, -90, 27],
        [-72, -55, 31],
        [-31, -5, 20],
      ],
      3.2,
      7,
    ),
  );
}

export function proGlove(put, low, side) {
  const finish = (mat, g) =>
    put(mat === "black" ? "weave" : mat === "leather" ? "vinyl" : mat, g);
  glove(finish, low, side, low ? undefined : { cuff, roll, fingerPad });
  if (low) return;
  if (side === "L") catcher(put);
  else {
    thumb(put);
    if (side === "R") blocker(put);
  }
}
