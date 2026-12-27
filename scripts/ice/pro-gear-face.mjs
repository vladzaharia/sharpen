import { loft, mix, ring, samples, shell, sweep } from "./gear-geometry.mjs";

// A generic head, independent of the recorded players. The longitudinal
// profiles are shared by the skin, eyelids, eyebrows, lips and hairline.
const skull = [
  // Height, half-width, front, back, frontal curvature.
  [-116, 13, 73, 47, 0.91],
  [-113, 29, 82, 26, 0.89],
  [-108, 46, 88, 2, 0.84],
  [-102, 54, 88, -22, 0.81],
  [-96, 58, 87.8, -35, 0.79],
  [-88, 61, 87.1, -49, 0.78],
  [-79, 64, 87.2, -62, 0.78],
  [-68, 67, 88, -75, 0.79],
  [-58, 69, 89, -82, 0.81],
  [-48, 72, 89, -88, 0.83],
  [-37, 75, 90, -93, 0.84],
  [-29, 76, 90, -97, 0.86],
  [-18, 75, 91, -102, 0.89],
  [-7, 76, 93, -105, 0.87],
  [7, 78, 95, -106, 0.88],
  [26, 80, 95, -105, 0.93],
  [51, 77, 88, -94, 0.96],
  [79, 65, 66, -72, 1],
];
const bridge = [
  // Height, projection, half-width.
  [-65, 0, 8],
  [-61, 2.8, 6],
  [-58, 7, 7.4],
  [-55, 16, 9.1],
  [-51, 23, 10.3],
  [-47, 24, 10.7],
  [-43, 21, 10.3],
  [-35, 15, 9.6],
  [-23, 10, 8.3],
  [-15, 7.8, 8.1],
  [-8, 5.4, 9.5],
  [4, 1, 12],
  [14, 0, 11],
];
const clamp = (x) => Math.max(0, Math.min(1, x));
const bell = (x, width) => Math.exp(-((x / width) ** 2));
const relief = (x, y, w, h) => bell(x, w) * bell(y, h);
const ease = (t) => t * t * (3 - 2 * t);
const smooth = (lo, hi, x) => ease(clamp((x - lo) / (hi - lo)));
function interpolate(curve, y) {
  const k = curve.findIndex((row) => row[0] >= y);
  if (k < 0) return curve.at(-1);
  if (k === 0) return curve[0];
  const a = curve[Math.max(0, k - 2)],
    b = curve[k - 1],
    c = curve[k],
    d = curve[Math.min(k + 1, curve.length - 1)];
  const dy = c[0] - b[0],
    t = (y - b[0]) / dy;
  return b.map((v, j) => {
    const before = ((c[j] - a[j]) * dy) / (c[0] - a[0]);
    const after = ((d[j] - v) * dy) / (d[0] - b[0]);
    return mix(v, c[j], ease(t)) + t * (1 - t) * ((1 - t) * before - t * after);
  });
}
function tissue(rows, wrap = false, cap = false) {
  const geo = loft(rows, wrap, cap);
  let index = 0;
  for (const row of rows)
    for (const [, , , r = 1, g = r, b = r] of row)
      geo.attributes.color.setXYZ(index++, clamp(r), clamp(g), clamp(b));
  return geo;
}
const seam = (x) =>
  -77.2 -
  0.23 * bell(x, 2.7) +
  0.52 * bell(Math.abs(x) - 6, 4) -
  0.39 * bell(Math.abs(x) - 22, 4);
const brow = (x) =>
  -6.2 + 1.2 * bell(x - 34, 13) - 1.1 * bell(x - 14, 7) - 2.1 * bell(x - 53, 7);

function sculpt(y) {
  const [, w, front, back, p] = interpolate(skull, y);
  const [, height, r] = interpolate(bridge, y);
  const section = (x, rear = false) => {
    const f = Math.max(0, 1 - (x / w) ** 2) ** (rear ? 0.5 : p * 0.5);
    const z = (front + back + (rear ? -1 : 1) * f * (front - back)) * 0.5;
    const u = Math.abs(x);
    const jaw =
      (11 * smooth(14, 69, u) + (rear ? 18 * f : 0)) * bell(y + 101, 29);
    if (rear) return [x, y + jaw, z, 0.54, 0.49, 0.45];
    const orbit = relief(u - 31, y + 17, 19, 9);
    const arch = relief(u - 30, y - brow(u), 23, 6.1);
    const lowerLid = relief(u - 32, y + 25, 17, 3.8);
    const cheek = relief(u - 46, y + 36, 18, 13);
    const cheekHollow = relief(u - 51, y + 61, 14, 16);
    const wing = relief(u - 11.6, y + 53, 5.5, 5.9);
    const nostril = relief(u - 8.5 - 0.34 * (y + 56), y + 56.5, 3.4, 1.3);
    const alar = relief(u - 16.8, y + 54, 2.3, 5);
    const nose = height * bell(u, r) + 8.3 * wing - 2.6 * nostril - 1.4 * alar;
    const philtrum = relief(u - 3.6, y + 66, 2.3, 5.6);
    const lip = relief(u, y - seam(u), 23, 7);
    const fold = relief(u - 18 + 0.52 * (y + 58), y + 64, 2.5, 11);
    const mouth =
      2.8 * lip +
      1.4 * philtrum -
      0.84 * fold -
      1.1 * relief(u - 23, y + 78, 3.1, 3.9);
    const chin =
      2.5 * relief(u, y + 102, 24, 11) - 1.9 * relief(u, y + 87, 17, 4.5);
    const depth =
      z +
      nose +
      mouth +
      chin -
      4.7 * orbit +
      3.6 * arch +
      1.4 * lowerLid +
      3.8 * cheek -
      1.7 * cheekHollow;
    const stubble = clamp(
      smooth(-64, -97, y) +
        0.56 * relief(u - 57, y + 71, 12, 26) +
        0.44 * relief(u, y + 68, 19, 6),
    );
    const under = relief(u, y + 61, 15, 4);
    const grain =
      (0.022 + 0.057 * stubble) *
      Math.sin(33 * y + 16 * x) *
      Math.cos(3.8 * x - 4.2 * y);
    const shade =
      (0.95 -
        0.25 * stubble +
        grain -
        0.44 * orbit -
        0.12 * lowerLid -
        0.78 * nostril -
        0.24 * alar -
        0.22 * under -
        0.055 * fold) *
      (1 - 0.39 * smooth(-4, 25, y)) *
      (0.66 + 0.34 * f);
    const flush = 0.065 * cheek + 0.05 * wing + 0.05 * orbit;
    return [
      x,
      y + jaw,
      depth,
      shade,
      shade * (1 - flush + 0.05 * stubble),
      shade * (1 - 0.65 * flush + 0.16 * stubble),
    ];
  };
  return [section, w];
}
function onFace(x, y, offset = 0) {
  const [at] = sculpt(y);
  return [x, y, at(x)[2] + offset];
}

function eyes(both, low) {
  const eye = (t, a, lift = 0) => {
    const f = Math.max(0, Math.sin(Math.PI * t)) ** 0.69;
    const x = mix(15.2, 48.1, t);
    const base = -18.7 + 1.2 * t;
    const y = base + f * (a > 0 ? 4.55 * a : 3.45 * a);
    const p = onFace(x, y);
    p[2] += 1 + f * (4.2 - 1.4 * a * a) + lift;
    return p;
  };
  const iris = (i, j) => {
    const t = mix(0.007, 0.993, i);
    const a = j * 2 - 1;
    const p = eye(t, a, low ? 1.6 : 0);
    const x = p[0] - 30.5,
      y = p[1] + 17.4;
    const r = Math.hypot(x * 1.02, y);
    const angle = Math.atan2(y, x);
    const fibre = low
      ? 0
      : 0.18 * Math.sin(37 * angle + 2.2 * r) * Math.sin(17 * angle - 0.4 * r);
    const irisLight =
      (0.92 - 0.42 * a + fibre) * (1 - 0.65 * smooth(4.2, 5.45, r));
    const pupil = smooth(2.15, 2.85, r);
    const rim = smooth(5.5, 5.94, r);
    const white =
      (0.31 - 0.14 * a - 0.094 * a * a) * (0.6 + 0.4 * Math.sin(Math.PI * t));
    const glint = low ? 0 : relief(x + 1.55, y - 1.75, 0.59, 0.57);
    const color = (iris, sclera) =>
      mix(0.008 + iris * pupil * irisLight, white * sclera, rim) + glint;
    return [...p, color(0.092, 1), color(0.056, 0.91), color(0.033, 0.84)];
  };
  const cols = low ? 11 : 55,
    rows = low ? 4 : 17;
  both(
    "white",
    tissue(
      samples(rows, (j) =>
        samples(cols, (i) => iris(i / (cols - 1), j / (rows - 1))),
      ),
      false,
    ),
  );
  for (const sign of [-1, 1]) {
    // The free edge shares its exact curve with the eye. A raised tarsal
    // fold and a soft lower roll blend back into the cheek and brow.
    const lid = (t, v) => {
      const p = eye(t, sign, low ? 1.9 : 0.1);
      const f = Math.max(0, Math.sin(Math.PI * t)) ** 0.7;
      const height = sign === 1 ? 7.8 : 6.1;
      const y = p[1] + sign * v * (1 + f * height);
      const lift = sign === 1 ? 1.5 : 1;
      const z =
        mix(p[2], onFace(p[0], y, -0.7)[2], smooth(0.11, 1, v)) +
        lift * f * bell(v - 0.24, 0.18);
      const value =
        0.86 -
        0.13 * (1 - f) -
        0.27 * bell(v - 0.06, 0.075) -
        0.17 * bell(v - 0.66, 0.16);
      return [p[0], y, z, value, value * 0.91, value * 0.9];
    };
    const samplesX = low ? 9 : 33,
      samplesY = low ? 3 : 8;
    both(
      "face",
      tissue(
        samples(samplesY, (j) =>
          samples(samplesX, (i) =>
            lid(
              i / (samplesX - 1),
              sign === 1 ? j / (samplesY - 1) : 1 - j / (samplesY - 1),
            ),
          ),
        ),
      ),
    );
    if (!low && sign === 1) {
      both(
        "hide",
        sweep(
          samples(25, (i) => [
            ...eye(i / 24, 1, 0.5),
            0.32 + 0.61 * Math.sin((i * Math.PI) / 24),
          ]),
          0.73,
          5,
        ),
      );
    }
  }
  const browLine = (t, v) => {
    const x = mix(12.2, 55, t);
    const y =
      brow(x) +
      v *
        (0.84 + 2.54 * bell(t - 0.41, 0.47)) *
        (1 - 0.58 * t ** 3) *
        smooth(-0.025, 0.1, t);
    const p = onFace(x, y, 0.67 + (1 - v * v) * 0.58);
    const shade = 0.44 + 0.36 * t + 0.18 * v * v;
    return [...p, shade, shade * 0.86, shade * 0.78];
  };
  both(
    "hide",
    tissue(
      samples(low ? 3 : 6, (j) =>
        samples(low ? 7 : 27, (i) =>
          browLine(i / (low ? 6 : 26), -1 + (2 * j) / (low ? 2 : 5)),
        ),
      ),
    ),
  );
  if (low) return;
  for (let i = 0; i < 28; i++) {
    const t = i / 31;
    const path = samples(3, (j) => {
      const u = t + 0.044 * j;
      const a = -0.92 + 0.28 * Math.sin(i * 8) + (0.83 - 0.49 * t) * j;
      const [x, y, z] = browLine(u, a);
      return [x, y, z + 0.18, 1 - 0.42 * j, 0.5 + 0.4 * Math.sin(i * 27) ** 2];
    });
    both("hide", sweep(path, 0.36, 4));
  }
}

function lips(put, low) {
  const q = low ? 12 : 44;
  const curve = (t, v) => {
    const x = 24.9 * t,
      u = Math.abs(x);
    const width = Math.max(0.04, 1 - t * t) ** 0.71;
    const upper = v >= 0;
    const h = upper ? 2.4 + 1.2 * bell(u - 6, 3.7) : 4.9;
    const y = seam(x) + width * v * h;
    const bulge = upper ? 1.35 : 2.1;
    const elevation =
      width * (0.65 + bulge * bell(Math.abs(v) - 0.38, 0.33)) -
      1.1 * smooth(0.8, 1, Math.abs(v));
    const p = onFace(x, y, elevation + (low ? 1 : 0));
    const shade =
      (upper ? 0.71 : 0.83) *
      (0.69 + 0.31 * width) *
      (1 - 0.62 * bell(v, 0.17));
    return [
      ...p,
      shade,
      shade * (upper ? 0.68 : 0.76),
      shade * (upper ? 0.71 : 0.83),
    ];
  };
  put(
    "face",
    tissue(
      samples(low ? 5 : 15, (j) =>
        samples(q + 1, (i) =>
          curve((2 * i) / q - 1, (2 * j) / (low ? 4 : 14) - 1),
        ),
      ),
    ),
  );
  if (!low)
    put(
      "hide",
      sweep(
        samples(29, (i) => {
          const [x, y, z] = curve(i / 14 - 1, 0);
          return [
            x,
            y,
            z + 0.45,
            0.3 + 0.65 * Math.sin((i * Math.PI) / 28),
            0.54,
          ];
        }),
        0.51,
        5,
      ),
    );
}

function ears(both, low) {
  const at = (a, r, bump = 0) => {
    const y = 29 * r * Math.sin(a);
    const z = 16 * r * Math.cos(a) - y * 0.16;
    const helix = 7.8 * bell(r - 0.81, 0.16);
    const tragus = 3.1 * relief(z - 8, y + 3, 3.6, 5.3);
    const x = 76 + helix + tragus + 0.11 * y + 3 * bell(y + 18, 9);
    const shade = 0.9 - 0.57 * bell(r, 0.53) - 0.14 * bell(r - 1, 0.11);
    return [x + bump, -23 + y, -7 + z, shade, shade * 0.86, shade * 0.83];
  };
  both(
    "face",
    tissue(
      [1.11, 1, 0.85, 0.71, 0.53, 0.32, 0.09].map((r) =>
        ring(low ? 8 : 24, (a) => at(-a, r, r > 1 ? -8 : 0)),
      ),
      true,
      "end",
    ),
  );
  if (!low) {
    both(
      "face",
      sweep(
        samples(14, (i) => [
          ...at(1.18 + 0.258 * i, 0.54, 1.55).slice(0, 3),
          0.4 + 0.63 * Math.sin((Math.PI * i) / 13),
          0.72,
        ]),
        2.3,
        7,
      ),
    );
  }
}

function hair(put, low) {
  const line = (a, k) => {
    const yaw = Math.abs(a);
    const h = -18 - 34 * smooth(1.67, 2.7, yaw) - 17 * bell(yaw - 1.34, 0.13);
    const y = mix(h, 37, k);
    const [at, r] = sculpt(y);
    const x = r * Math.sin(a);
    const p = at(x, Math.cos(a) < 0);
    const rise =
      (2 +
        3 * k +
        0.74 * Math.sin(92 * a + 2 * k) * Math.cos(17 * a + 2.5 * k)) *
      smooth(1.18, 1.31, yaw) *
      smooth(0, 0.15, k);
    const shade =
      0.45 + 0.25 * Math.cos(32 * a) ** 2 + 0.13 * Math.cos(14 * a + 3 * k);
    return [x + rise * Math.sin(a), p[1], p[2] + rise * Math.cos(a), shade];
  };
  const n = low ? 10 : 66;
  put(
    "hide",
    loft(
      samples(low ? 3 : 9, (j) =>
        samples(2 * n + 1, (i) => {
          const yaw = mix(1.18, Math.PI, i <= n ? i / n : 2 - i / n);
          return line(i <= n ? yaw : -yaw, j / (low ? 2 : 8));
        }),
      ),
      false,
    ),
  );
}

function neck(add, low) {
  add(
    "neck",
    "face",
    loft(
      [
        [-58, 68, 69, -77, 0.72],
        [-25, 61, 49, -75, 0.87],
        [1, 57, 38, -74, 0.81],
        [28, 54, 27, -80, 0.66],
        [63, 62, 22, -88, 0.41],
        [81, 66, 23, -89, 0.35],
      ].map(([y, r, f, b, c]) =>
        ring(low ? 10 : 32, (a) => {
          const tendon =
            2.7 * bell(Math.acos(Math.cos(a)) - (1.01 + y * 0.011), 0.14);
          return [
            (r + tendon) * Math.sin(a),
            y,
            (f + b) / 2 + ((f - b) / 2 + tendon) * Math.cos(a),
            c,
          ];
        }),
      ),
      true,
      true,
    ),
  );
  add(
    "neck",
    "weave",
    shell(
      [
        [-106, 82, 82, -90, 0.48],
        [-51, 81, 73, -87, 0.8],
        [-36, 76, 65, -83, 0.77],
        [-25, 68, 58, -80],
        [-23, 60, 46, -74, 0.52],
      ],
      low ? 9 : 26,
    ),
  );
  if (!low)
    add(
      "neck",
      "vinyl",
      shell(
        [
          [-34, 77, 66, -84],
          [-30, 75, 64, -83],
        ],
        26,
        1,
        false,
      ),
    );
}

export function proFace(add, put, both, low) {
  const heights = low
    ? skull.map((s) => s[0])
    : [
        ...samples(16, (i) => mix(-116, -88, i / 16)),
        ...samples(69, (i) => mix(-88, -6, i / 69)),
        ...samples(11, (i) => mix(-6, 79, i / 10)),
      ];
  const n = low ? 16 : 116,
    back = low ? 8 : 20;
  put(
    "face",
    tissue(
      heights.map((y) => {
        const [at, r] = sculpt(y);
        return samples(n + back, (i) => {
          const a =
            i < n ? Math.PI * (i / n - 0.5) : Math.PI * ((i - n) / back + 0.5);
          return at(r * Math.sin(a), i > n);
        });
      }),
      true,
      true,
    ),
  );
  eyes(both, low);
  lips(put, low);
  ears(both, low);
  hair(put, low);
  neck(add, low);
}
