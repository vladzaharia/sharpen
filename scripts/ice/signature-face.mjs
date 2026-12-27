import { loft, mix, ring, samples, shell, sweep } from "./gear-geometry.mjs";

// Original sculpt in millimetres around the helmet pivot. Each horizontal
// section describes one side of the face from bridge to temple and nape.
// Tight stations at the tip, nostrils and chin hold the planes of the face.
const cuts = [0, 0.115, 0.208, 0.315, 0.455, 0.6, 0.76, 0.895, 0.97, 1];
const sections = [
  // y, half-width, front depths across the face, back
  [-118, 23, 76, 76, 76, 75, 74, 73, 71, 68, 65, 62, 53],
  [-116, 35, 85, 85, 85, 84, 83, 81, 77, 71, 66, 59, 40],
  [-111, 48, 91, 91, 91, 90, 88, 84, 77, 69, 57, 47, 19],
  [-104, 57, 93, 93, 93, 92, 89, 84, 77, 67, 54, 37, 0],
  [-98, 61, 94, 94, 93, 92, 89, 84, 76, 65, 50, 30, -16],
  [-91, 65, 92, 92, 91, 90, 88, 82, 74, 64, 47, 24, -38],
  [-86, 66, 90, 90, 90, 89, 87, 81, 73, 62, 45, 19, -48],
  [-80, 67, 93, 93, 92, 91, 87, 81, 72, 61, 43, 16, -56],
  [-74, 68, 94, 94, 93, 91, 87, 80, 71, 59, 41, 13, -63],
  [-66, 69, 93, 94, 92, 90, 86, 79, 70, 57, 39, 10, -70],
  [-60, 70, 94, 94, 92, 89, 85, 79, 69, 56, 38, 8, -75],
  [-57, 71, 101, 96, 94, 89, 85, 79, 69, 56, 38, 7, -78],
  [-54, 72, 111, 104, 99, 90, 86, 80, 70, 57, 38, 6, -80],
  [-50, 73, 116, 109, 100, 91, 87, 81, 72, 58, 39, 5, -83],
  [-46, 74, 116, 108, 96, 90, 87, 82, 73, 59, 39, 3, -85],
  [-39, 76, 111, 102, 91, 88, 87, 83, 74, 60, 39, 1, -90],
  [-33, 77, 107, 99, 89, 86, 86, 82, 74, 60, 39, 0, -94],
  [-27, 77, 104, 96, 86, 84, 84, 79, 71, 57, 36, -1, -98],
  [-21, 76, 102, 94, 85, 80, 78, 74, 67, 54, 34, -2, -101],
  [-15, 76, 102, 95, 89, 84, 81, 76, 68, 54, 33, -3, -103],
  [-9, 77, 102, 98, 96, 93, 88, 82, 71, 55, 33, -3, -104],
  [-4, 78, 101, 99, 98, 96, 93, 86, 73, 56, 33, -3, -105],
  [3, 79, 99, 99, 98, 97, 94, 87, 74, 57, 33, -4, -106],
  [14, 80, 98, 98, 97, 95, 91, 84, 73, 58, 34, -4, -107],
  [31, 81, 97, 97, 96, 93, 88, 81, 70, 54, 30, -5, -106],
  [61, 76, 85, 85, 83, 80, 76, 69, 58, 44, 24, -5, -96],
  [87, 60, 60, 60, 59, 56, 52, 46, 37, 26, 14, -5, -70],
];
const clamp = (x) => Math.max(0, Math.min(1, x));
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const bell = (x, width) => Math.exp(-((x / width) ** 2));
const spot = (x, y, w, h) => bell(x, w) * bell(y, h);
const grid = (n, at) => samples(n + 1, (i) => at(i / n));

// Cubic interpolation with restrained tangents keeps the cheek, orbit and
// jaw transitions clear under broad rink lights.
function sample(xs, ys, x) {
  const k = xs.findIndex((v) => v >= x);
  if (k < 0) return ys.at(-1);
  if (!k) return ys[0];
  const i = k - 1,
    a = Math.max(0, i - 1),
    b = Math.min(xs.length - 1, k + 1);
  const span = xs[k] - xs[i],
    t = (x - xs[i]) / span;
  const s = ((ys[k] - ys[a]) * span) / (xs[k] - xs[a]);
  const e = ((ys[b] - ys[i]) * span) / (xs[b] - xs[i]);
  return (
    mix(ys[i], ys[k], t * t * (3 - 2 * t)) +
    0.81 * t * (1 - t) * ((1 - t) * s - t * e)
  );
}
const levels = sections.map((r) => r[0]);
const columns = sections[0]
  .slice(1)
  .map((_, i) => sections.map((row) => row[i + 1]));
function contour(y) {
  const [width, ...z] = columns.map((col) => sample(levels, col, y));
  return { width, z };
}

function plane(y, u, rear = false, section = contour(y)) {
  const { width, z } = section;
  const x = u * width,
    f = Math.abs(u),
    q = Math.abs(x);
  const fall = Math.sqrt(Math.max(0, 1 - u * u));
  const jaw =
    bell(y + 104, 25) * (10 * smooth(0.64, 1, f) + (rear ? 16 * fall : 0));
  if (rear) return [x, y + jaw, mix(z.at(-2), z.at(-1), fall)];
  const nostril = spot(q - 10.6, y + 55.5, 3.6, 2);
  const fluting = spot(q - 3.4, y + 65.4, 2.4, 5.4);
  const dimple = spot(q - 27, y + 77, 3.7, 4.6);
  const cleft = spot(x, y + 101, 3.3, 6);
  const ala = spot(q - 12.5, y + 53, 4.5, 4);
  const groove = spot(q - 17.8, y + 54, 2.6, 5.7);
  const depth =
    sample(cuts, z, f) -
    2.1 * nostril +
    fluting -
    1.5 * dimple -
    0.9 * cleft +
    2.75 * ala -
    1.3 * groove;
  return [x, y + jaw, depth];
}
function face(x, y, rise = 0) {
  const row = contour(y);
  const p = plane(y, x / row.width, false, row);
  p[2] += rise;
  return p;
}
function shaded(rows, wrap = false, cap = false) {
  const g = loft(rows, wrap, cap);
  let i = 0;
  for (const row of rows)
    for (const [, , , r = 1, k = r, b = r] of row)
      g.attributes.color.setXYZ(i++, clamp(r), clamp(k), clamp(b));
  return g;
}

function base(put, low) {
  const front = low ? 24 : 76,
    back = low ? 8 : 20;
  const rows = low
    ? levels.filter(
        (_y, i) => ![1, 3, 5, 7, 9, 11, 14, 16, 19, 21, 24].includes(i),
      )
    : levels.flatMap((y, i) => (i ? [mix(levels[i - 1], y, 0.5), y] : [y]));
  put(
    "tan",
    shaded(
      rows.map((y) => {
        const c = contour(y);
        return samples(front + back, (i) => {
          const isRear = i > front;
          const a =
            Math.PI * (isRear ? 0.5 + (i - front) / back : i / front - 0.5);
          const p = plane(y, Math.sin(a), isRear, c);
          const x = Math.abs(p[0]);
          const brow = spot(x - 30, y + 14, 23, 9);
          const eye = spot(x - 33, y + 22, 21, 11);
          const under = spot(x - 11, y + 58, 9, 3.7);
          const flush =
            spot(x - 46, y + 38, 21, 16) + 0.6 * spot(x, y + 49, 18, 10);
          const hollow = spot(x - 54, y + 62, 18, 20);
          const fold = spot(x - 19 + 0.42 * (y + 55), y + 64, 2.6, 10);
          const side = spot(x - 10 + 0.16 * (y + 31), y + 32, 4.1, 14);
          const groove = spot(x - 17.8, y + 54, 2.8, 5.4);
          const chin = spot(x, y + 87, 20, 4.4);
          const temple = 0.96 - 0.31 * smooth(0.69, 1, Math.abs(Math.sin(a)));
          const light =
            (isRear ? 0.52 : temple) *
            (1 -
              0.22 * brow -
              0.4 * eye -
              0.38 * under -
              0.18 * hollow -
              0.14 * fold -
              0.23 * chin -
              0.2 * side -
              0.23 * groove) *
            (1 - 0.37 * smooth(0, 23, y));
          return [
            ...p,
            light,
            light * (1 - 0.13 * flush - 0.06 * under),
            light * (1 - 0.12 * flush + 0.09 * hollow),
          ];
        });
      }),
      true,
      true,
    ),
  );
}

// A single brow plane runs from the inner ridge to the outside of the orbit.
// Set the inner corners low and lift the temple end for an attentive gaze.
function gaze(both, low) {
  const eyeX = [14, 17.4, 23.5, 31.2, 39, 45, 50];
  const upper = [-22.75, -20.1, -17.8, -16.4, -16.3, -17.1, -19.61];
  const lower = [-23.2, -24.8, -26.5, -26.9, -26.8, -24.7, -20.11];
  const lens = (x, y, h = 0) => [
    x,
    y,
    88.8 -
      0.339 * (x - 31.8) -
      (x - 31.8) ** 2 / 43 -
      (y + 21.36) ** 2 / 36 +
      h,
  ];
  const edge = (x, top) => sample(eyeX, top ? upper : lower, x);
  const count = low ? 9 : 28;
  const patch = (n, m, point) => grid(m, (t) => grid(n, (u) => point(u, t)));
  const socket = (x, t) => mix(edge(x, false), edge(x, true), t);
  both(
    "sclera",
    shaded(
      patch(count, low ? 3 : 7, (u, v) => {
        const x = mix(eyeX[0], eyeX.at(-1), u);
        const brightness =
          (0.74 + 0.23 * Math.sin(Math.PI * u)) *
          (0.97 - 0.53 * smooth(0.49, 1, v));
        return [...lens(x, socket(x, v)), brightness, brightness, brightness];
      }),
    ),
  );
  // The iris and pupil are trimmed by the lid opening, including in profile.
  const disk = (paint, radius, h) => {
    both(
      paint,
      shaded(
        patch(low ? 9 : 24, low ? 4 : 12, (u, v) => {
          const dx = mix(-0.998, 0.998, u) * radius,
            x = 31.6 + dx;
          const rise = Math.sqrt(radius * radius - dx * dx);
          const lo = Math.max(-21.25 - rise, edge(x, false));
          const hi = Math.min(-21.25 + rise, edge(x, true));
          const y = mix(lo, hi, v);
          const r = Math.hypot(dx, y + 21.25) / radius;
          const shade =
            (1 - 0.74 * smooth(0.72, 1, r)) * (1 - 0.64 * smooth(-24, -16, y));
          return [...lens(x, y, h), shade, shade, shade];
        }),
      ),
    );
  };
  disk("iris", 7.12, low ? 0.64 : 0.21);
  disk("brow", 4.12, low ? 1.16 : 0.4);
  const glint = (x, y, r) =>
    both(
      "white",
      loft(
        [1, 0.8, 0.14].map((f, i) =>
          ring(low ? 6 : 12, (a) =>
            lens(
              x + r * f * Math.cos(a),
              y + r * f * Math.sin(a),
              (low ? 1.4 : 0.57) + i * 0.13,
            ),
          ),
        ),
        true,
        "end",
      ),
    );
  glint(29.75, -19.63, 1.31);
  if (!low) glint(34.57, -23.5, 0.52);
  for (const s of [-1, 1]) {
    const lid = (u, v) => {
      const x = mix(eyeX[0], eyeX.at(-1), u),
        y0 = edge(x, s > 0);
      const bow = Math.sin(Math.PI * u) ** 0.64;
      const y = y0 + v * s * (2 + (s > 0 ? 7 : 6) * bow);
      const start = lens(x, y0, 0.32)[2];
      const end = face(x, y, -0.27)[2];
      const z =
        mix(start, end, 0.33 * v + 0.67 * smooth(0, 1, v)) +
        (s > 0 ? 1.03 : 0.55) * bow * bell(v - 0.24, 0.17);
      const shade =
        0.89 -
        0.21 * (1 - bow) -
        (s > 0 ? 0.26 : 0.12) * bell(v - 0.75, 0.15) -
        0.14 * bell(v, 0.21);
      return [x, y, z, shade, shade * 0.86, shade * 0.83];
    };
    both(
      "tan",
      shaded(patch(count, low ? 2 : 7, (u, v) => lid(u, s === 1 ? v : 1 - v))),
    );
    if (!low || s === 1) {
      both(
        s > 0 ? "brow" : "lip",
        sweep(
          grid(count, (t) => {
            const [x, y, z] = lid(t, 0);
            return [
              x,
              y,
              z + 0.42,
              0.45 + 0.55 * Math.sin(Math.PI * t) ** 0.6,
              0.8,
            ];
          }),
          s === 1 ? 0.94 : 0.42,
          low ? 4 : 7,
        ),
      );
    }
  }
  const brow = (u, v) => {
    const x = mix(8, 59, u);
    const bottom = sample(
      [8, 12, 25, 41, 49, 59],
      [-10.6, -13.4, -10.3, -7.2, -7.8, -11.7],
      x,
    );
    const top = sample(
      [8, 12, 25, 41, 49, 59],
      [-10.2, -5.5, -0.8, 0.3, -1.7, -11.15],
      x,
    );
    const y = mix(bottom, top, v);
    const ridge = 1.55 * Math.sin(Math.PI * v) ** 0.5;
    const p = face(x, y, (low ? 2.2 : 0.92) + ridge);
    const shade = 0.68 + 0.26 * v + 0.06 * u;
    return [...p, shade, shade * 0.94, shade * 0.9];
  };
  both("brow", shaded(patch(low ? 9 : 27, low ? 2 : 5, brow)));
}

function mouth(put, both, low) {
  const seam = (t) =>
    -76.4 + 0.66 * bell(Math.abs(t) - 0.27, 0.2) + 1.21 * t ** 3 - 0.64 * t * t;
  const lip = (t, v) => {
    const x = 28 * t,
      u = Math.abs(t);
    const height =
      (v > 0 ? 3.7 + 1.84 * bell(u - 0.26, 0.22) : 6.3) *
      (1 - 0.97 * u ** 1.67);
    const y = seam(t) + v * height;
    const lift =
      (1 - 0.87 * u * u) * (1.4 + 1.74 * bell(Math.abs(v) - 0.4, 0.28)) -
      1.1 * Math.abs(v) ** 4;
    const p = face(x, y, lift + (low ? 1 : 0));
    const shade =
      (v > 0 ? 0.63 : 0.94) * (1 - 0.55 * bell(v, 0.21)) * (1 - 0.29 * u);
    return [...p, shade, shade, shade];
  };
  put(
    "lip",
    shaded(
      grid(low ? 4 : 10, (v) =>
        grid(low ? 14 : 36, (t) => lip(2 * t - 1, 2 * v - 1)),
      ),
    ),
  );
  put(
    "brow",
    sweep(
      grid(low ? 12 : 34, (t) => {
        const [x, y, z] = lip(2 * t - 1, 0);
        return [
          x,
          y,
          z + 0.91,
          0.52 + 0.48 * Math.sin(t * Math.PI) ** 0.55,
          0.84,
        ];
      }),
      0.92,
      low ? 4 : 7,
    ),
  );
  const nostril = grid(low ? 5 : 12, (t) => {
    const x = 5.4 + t * 9.8,
      y = -56.6 + 2.25 * Math.sin(2.67 * t) + 0.28 * t;
    return [
      ...face(x, y, low ? 1.3 : 0.54),
      0.23 + 0.8 * Math.sin(t * Math.PI) ** 0.69,
      0.76,
    ];
  });
  both("beard", sweep(nostril, 1.43, low ? 4 : 7, [0, 1, 0], 1.24));
}

function beard(both, low) {
  // The beard follows the square jaw right around to the sideburn. Leave
  // the plane under the lower lip open to distinguish lip from chin.
  const stops = [
    0, 0.13, 0.25, 0.39, 0.48, 0.6, 0.77, 0.87, 0.93, 0.972, 0.999,
  ];
  const border = [-85, -86, -90, -85, -75, -69, -61, -53, -41, -35, -50];
  const growth = (u, v, rear = false) => {
    const y0 = rear
        ? mix(-50, -91, smooth(1, 0.27, u))
        : sample(stops, border, u),
      y = mix(-118, y0, v);
    const [x, h, z] = plane(y, u, rear);
    const scale = (low ? 2.2 : 1.25) + 1.8 * bell(y + 102, 15);
    const f = (rear ? -1 : 1) * Math.sqrt(Math.max(0, 1 - u * u));
    const shade =
      0.66 + 0.25 * f + 0.09 * bell(y + 104, 12) - 0.25 * smooth(0.94, 1, v);
    return [
      x + scale * u,
      h - scale * bell(y + 117, 6),
      z + scale * f,
      shade,
      shade * 0.98,
      shade * 0.94,
    ];
  };
  const nx = low ? 15 : 42,
    ny = low ? 6 : 25;
  const field = grid(ny, (v) => [
    ...grid(nx, (u) => growth(u, v)),
    ...grid(low ? 5 : 13, (t) =>
      growth(Math.cos(Math.PI * 0.5 * t), v, true),
    ).slice(1),
  ]);
  // Turn the lower beard edge under the jaw into the throat.
  const under = field[0].map(([x, h, z]) => [x * 0.76, h - 1.4, z - 20, 0.48]);
  both("beard", shaded([under, ...field]));
  const moustache = (t, v) => {
    const x = 0.04 + 32 * t;
    const y = mix(
      sample(
        [0, 0.23, 0.51, 0.72, 0.91, 1],
        [-71.5, -70.4, -71.7, -74, -80, -82],
        t,
      ),
      sample(
        [0, 0.23, 0.51, 0.72, 0.91, 1],
        [-64.7, -63.1, -64.8, -67.6, -72.8, -78],
        t,
      ),
      v,
    );
    const p = face(x, y, (low ? 1.7 : 0.83) + 0.82 * Math.sin(v * Math.PI));
    const shade = 0.85 - 0.18 * t + 0.1 * v;
    return [...p, shade, shade * 0.92, shade * 0.89];
  };
  both(
    "beard",
    shaded(
      grid(low ? 2 : 5, (v) => grid(low ? 8 : 24, (u) => moustache(u, v))),
    ),
  );
}

function hairAndEars(both, low) {
  const hair = (u, v) => {
    const a = mix(0.93, Math.PI, u);
    const edge = sample(
      [0.93, 1.09, 1.19, 1.29, 1.45, 1.63, 1.85, 2.05, 2.43, Math.PI],
      [35, 5, -16, -46, -42, 4, -17, -54, -69, -77],
      a,
    );
    const y = mix(edge, 48, v);
    const [x, h, z] = plane(y, Math.sin(a), a > Math.PI / 2);
    const depth =
      2.4 + 3.7 * smooth(1.7, 2.2, a) + 1.1 * Math.cos(18 * a + v * 2);
    const shade = 0.69 + 0.16 * Math.cos(12 * a + v * 3) + 0.08 * v;
    return [x + depth * Math.sin(a), h, z + depth * Math.cos(a), shade];
  };
  both(
    "brow",
    loft(
      grid(low ? 3 : 8, (v) => grid(low ? 10 : 50, (u) => hair(u, v))),
      false,
    ),
  );
  const ear = (a, r) => {
    const z = Math.cos(a) * r * 16;
    const h = Math.sin(a) * r * 30;
    const x =
      76.2 + 0.086 * h + 9.4 * bell(r - 0.8, 0.19) + 2.5 * bell(h + 21, 7);
    const shade = 0.89 - 0.63 * bell(r, 0.46) - 0.16 * bell(r - 1, 0.1);
    return [
      x - (r > 1 ? 8 : 0),
      h - 22,
      z - 8 - 0.19 * h,
      shade,
      shade * 0.78,
      shade * 0.74,
    ];
  };
  both(
    "tan",
    shaded(
      (low
        ? [1.15, 0.82, 0.56, 0.1]
        : [1.14, 1, 0.89, 0.78, 0.67, 0.5, 0.3, 0.09]
      ).map((r) => ring(low ? 8 : 25, (a) => ear(-a, r))),
      true,
      "end",
    ),
  );
  if (!low) {
    both(
      "tan",
      sweep(
        grid(14, (t) => {
          const [x, y, z] = ear(0.76 + 3.94 * t, 0.5);
          return [x + 1.4, y, z, 0.35 + 0.72 * Math.sin(t * Math.PI), 0.73];
        }),
        2.5,
        7,
      ),
    );
  }
}

function collar(add, low) {
  const rows = [
    [-57, 69, 64, -78, 0.74],
    [-32, 62, 51, -76, 0.87],
    [-9, 60, 53, -78, 0.72],
    [19, 58, 42, -83, 0.59],
    [58, 65, 24, -88, 0.36],
    [78, 67, 21, -90, 0.31],
  ];
  add(
    "neck",
    "tan",
    loft(
      rows.map(([y, r, f, b, c]) =>
        ring(low ? 10 : 32, (a) => {
          const ridge = bell(Math.acos(Math.cos(a)) - 0.85 - 0.009 * y, 0.17);
          return [
            (r + 3 * ridge) * Math.sin(a),
            y,
            (f + b) / 2 + ((f - b) / 2 + 3 * ridge) * Math.cos(a),
            c * (0.81 + 0.19 * ridge),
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
        [-106, 82, 82, -90, 0.5],
        [-51, 81, 73, -87, 0.84],
        [-34, 76, 66, -83, 0.8],
        [-25, 68, 58, -80],
        [-23, 60, 46, -74, 0.6],
      ],
      low ? 9 : 24,
    ),
  );
  if (!low)
    add(
      "neck",
      "vinyl",
      shell(
        [
          [-34, 77, 67, -84],
          [-30, 75, 65, -83],
        ],
        24,
        1,
        false,
      ),
    );
}

export function signatureFace(add, put, both, low) {
  base(put, low);
  gaze(both, low);
  mouth(put, both, low);
  beard(both, low);
  hairAndEars(both, low);
  collar(add, low);
}
