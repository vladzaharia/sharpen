import { CatmullRomCurve3, TorusGeometry, TubeGeometry, Vector3 } from "three";
import { clamp, loft, pow, refine, smooth } from "./loft.mjs";
import { cutRaglan } from "./raglan.mjs";

const tau = 2 * Math.PI;
const { sin, cos, abs } = Math;
const blend = (first, last, t) => ({ [first]: 1 - t, [last]: t });
const along = (a, b, t) => clamp((t - a) / (b - a));
const wrinkle = (t, y) =>
  0.5 * sin(t * 7 + y * 11 + sin(y * 27 + t)) +
  0.26 * cos(t * 12 - y * 24) +
  0.16 * sin(18 * t + y * 32) +
  0.08 * sin(26 * t - 42 * y);
const weave = (angle, y) => sin(62 * y + sin(angle * 3) * 1.8 + angle * 2);
const shade = (wave, under = 1) => clamp((0.95 + wave * 0.14) * under, 0.33, 1);

function spine(_x, y) {
  return y < 1.19
    ? blend("pelvis", "spine", smooth(0.991, 1.235, y))
    : blend("spine", "chest", smooth(1.19, 1.354, y));
}

function shirt(add, low, goalie, style) {
  const raglan = style === "signature" || style === "playbook";
  // Shoulder-pad shelf and the loose hem over the breezers. Folds run down the
  // chest, diagonally around the side gussets, and bunch above the hips.
  const levels = [
    [0.891, 0.22, 0.16, -0.012],
    [0.887, 0.251, 0.179, -0.013],
    [0.898, 0.254, 0.18, -0.011],
    [0.929, 0.246, 0.175, -0.009],
    [0.972, 0.24, 0.172, -0.006],
    [1.009, 0.233, 0.163, -0.004],
    [1.047, 0.225, 0.157, -0.003],
    [1.075, 0.213, 0.15, -0.005],
    [1.103, 0.214, 0.155, -0.002],
    [1.145, 0.204, 0.149, 0],
    [1.19, 0.202, 0.145, 0.002],
    [1.243, 0.205, 0.152, 0.006],
    [1.297, 0.213, 0.157, 0.01],
    [1.355, 0.223, 0.165, 0.01],
    [1.413, 0.236, 0.166, 0.007],
    [1.462, 0.244, 0.151, 0.004],
    [1.494, 0.241, 0.138, 0.005],
    [1.515, 0.213, 0.124, 0.007],
    [1.531, 0.154, 0.108, 0.008],
    [1.542, 0.103, 0.091, 0.006],
    [1.548, 0.084, 0.079, 0.006],
  ];
  const pro = style === "pro" && !low;
  const rows = low
    ? levels.filter(
        (_, i) =>
          i !== 3 && i !== 5 && i !== 7 && i !== 9 && (i !== 12 || raglan),
      )
    : refine(levels, pro ? 6 : 3);
  const steps = low ? 24 : pro ? 112 : 64;
  const g = loft(rows, steps, ([y, rx, rz, mid], u) => {
    const a = (u - 0.25) * tau,
      s = sin(a),
      c = cos(a);
    const across = pow(s, 0.85),
      fore = pow(c, 0.84);
    const down = 1 - smooth(1.4, 1.548, y);
    const wave = wrinkle(a, y);
    const hip = 1 - smooth(0.94, 1.22, y);
    const side = abs(s) ** 3;
    const gather = Math.exp(-(((y - 1.13) / 0.1) ** 2));
    const fold = weave(a, y);
    const overlap = pro
      ? 0.0032 * side * sin(y * 141 + sin(a * 12 + 7 * y) * 1.6) +
        0.0014 * wave * sin(a * 29 - 27 * y) +
        0.005 * gather * sin(a * 4 + y * 98)
      : 0;
    const r =
      down *
      ((0.006 + 0.007 * side + 0.009 * hip) * wave +
        0.009 * gather * fold +
        0.004 * side * sin(y * 108 + 3 * sin(a * 4 + y * 9)) +
        overlap);
    const heel = 0.047 * fore * hip + 0.012 * side * hip;
    const v = along(1.551, 0.887, y);
    const neck = smooth(1.44, 1.55, y);
    return {
      xyz: [
        across * (rx * (goalie ? 1.12 : 1) + r),
        y +
          heel +
          0.007 * hip * sin(a * 3 + 2) -
          neck * Math.max(0, c) ** 7 * 0.058,
        fore * (rz * (goalie ? 1.14 : 1) + r) + mid,
      ],
      st: [0.005 + u * 0.99, (16 + 984 * v) / 2048],
      shade: shade(
        down * (0.78 * wave + 0.74 * gather * fold + overlap * 78),
        (1 - (pro ? 0.4 : 0.23) * side * smooth(1.086, 1.365, y)) *
          (1 - 0.12 * neck),
      ),
    };
  });
  const weights = (x, y, z) => {
    const thigh =
      smooth(0.028, 0.17, abs(x)) *
      (1 - smooth(0.875, 1.014, y)) *
      (0.37 + 0.2 * smooth(-0.135, 0.08, z));
    if (thigh > 0) return blend("pelvis", x > 0 ? "thighL" : "thighR", thigh);
    return spine(x, y);
  };
  const fit = raglan ? cutRaglan(g, rows, steps, weights, goalie) : undefined;
  if (!fit) add(null, "sweater", g, weights);
  // Folded, piped V-neck around the throat guard.
  const collar = [
    [1.517, 0.161, 0.145],
    [1.525, 0.15, 0.14],
    [1.541, 0.116, 0.119],
    [1.555, 0.101, 0.1],
    [1.557, 0.083, 0.083],
    [1.539, 0.076, 0.073],
  ];
  function band(rows, material, lift = 0) {
    add(
      null,
      material,
      loft(rows, low ? 24 : 64, ([y, w, d], t) => {
        const a = t * tau,
          front = cos(a);
        const f =
          (style === "vintage" ? 0.053 : 0.039) * Math.max(0, front) ** 6;
        return {
          xyz: [
            w * sin(a),
            y +
              lift -
              f +
              (raglan
                ? (0.003 + 0.025 * sin(a) ** 2) * smooth(0.078, 0.13, w)
                : 0),
            0.006 + (d + (raglan ? 0.004 : 0)) * front,
          ],
          shade: 0.92,
        };
      }),
      spine,
    );
  }
  // Return the raised band into the yoke so its lower lip is covered
  // when the player leans forward or the camera looks up from rink level.
  if (raglan)
    band(
      [[1.472, 0.134, 0.111], collar[0]],
      style === "signature" ? "black" : "trim",
    );
  band(collar, style === "vintage" ? "cream" : "stripe");
  band(
    [
      [1.52, 0.157, 0.144],
      [1.53, 0.142, 0.139],
    ],
    "trim",
    0.002,
  );
  band(
    [
      [1.543, 0.118, 0.12],
      [1.556, 0.104, 0.101],
      [1.56, 0.087, 0.084],
    ],
    style === "vintage" ? "saddle" : "black",
    0.002,
  );
  if (low) return fit;
  // Laces lie on top of the V and follow the chest as it turns.
  for (let i = 0; i < 3; i++) {
    for (const s of [-1, 1]) {
      const vintage = style === "vintage";
      const x = (vintage ? 0.023 : 0.017) + i * 0.005;
      const y = (vintage ? 1.408 : 1.438) + i * (vintage ? 0.019 : 0.014);
      const z =
        (goalie ? 1.14 : 1) * (vintage ? 0.174 - i * 0.007 : 0.17 - i * 0.005);
      const path = [
        [-x * s, y, z],
        [0, y + 0.007, z + 0.008],
        [x * s, y + 0.015, z - 0.004],
      ].map((p) => new Vector3(...p));
      const eyelet = new TorusGeometry(0.0046, 0.0016, 4, 8);
      eyelet.translate(-x * s, y, z - 0.001);
      add(null, "steel", eyelet, spine);
      add(
        null,
        vintage ? "cream" : "white",
        new TubeGeometry(
          new CatmullRomCurve3(path),
          6,
          vintage ? 0.0037 : 0.0025,
          5,
        ),
        spine,
      );
    }
  }
  return fit;
}

function sleeve(add, low, goalie, side, sign, pro, fit) {
  const base = `upper${side}`,
    end = `fore${side}`;
  const levels = [
    [0.926, 0.043, 0.048, 0.006],
    [0.944, 0.067, 0.067, 0.004],
    [0.982, 0.072, 0.075, 0.003],
    [1.016, 0.081, 0.085, 0],
    [1.055, 0.084, 0.087, -0.002],
    [1.104, 0.088, 0.09, -0.006],
    [1.136, 0.096, 0.103, -0.007],
    [1.165, 0.097, 0.105, -0.009],
    [1.199, 0.094, 0.097, -0.006],
    [1.232, 0.089, 0.096, 0],
    [1.267, 0.091, 0.104, 0],
    [1.324, 0.092, 0.107, 0.001],
    [1.375, 0.1, 0.117, 0.002],
    [1.43, 0.109, 0.129, 0.004],
    [1.465, 0.11, 0.129, 0.005],
    [1.5, 0.103, 0.116, 0.004],
    [1.524, 0.087, 0.1, 0.004],
    [1.541, 0.064, 0.075, 0.004],
    [1.551, 0.033, 0.046, 0.005],
    [1.554, 0.003, 0.003, 0.005],
  ];
  const rows = low
    ? levels.filter(
        (_, i) => i % 3 !== 1 || i === 1 || i === 19 || (fit && i >= 10),
      )
    : refine(levels, pro ? 4 : 2);
  const shape = loft(
    rows,
    fit?.steps ?? (low ? 14 : pro ? 56 : 34),
    ([y, w, d, z], t) => {
      const theta = (t - 0.5) * tau + (sign * Math.PI) / 2;
      const x = sin(theta),
        front = cos(theta);
      const cap = smooth(1.38, 1.551, y);
      const bunch = Math.exp(-(((y - 1.16) / 0.093) ** 2));
      const fold = weave(theta, y);
      const wave = wrinkle(theta, y + 0.07 * sign);
      const delta = pro
        ? 0.0028 * wave * sin(theta * 14 + y * 71) +
          0.0044 * bunch * pow(sin(y * 103 - 2 * sin(theta * 3)), 0.6)
        : 0;
      const r =
        (1 - cap) *
        (0.0055 * wave +
          0.005 * (0.3 + bunch) * fold +
          0.0029 * sin(y * 143 + 2 * sin(theta * 2)) +
          delta);
      const pad = goalie ? 1.17 : 1;
      const center = 0.202 + 0.014 * sin((y - 0.935) * 4.9) - 0.017 * cap;
      return {
        xyz: [
          sign * center + pow(x, 0.95) * (w * pad + r),
          y + 0.003 * wave * (1 - cap),
          z + pow(front, 0.92) * (d * pad + r),
        ],
        st: [
          (12 + 1000 * t) / 2048,
          (1043 + 986 * along(1.554, 0.926, y)) / 2048,
        ],
        shade: shade(
          (1 - cap) * (wave + 0.65 * bunch * fold + delta * 94),
          1 - (pro ? 0.34 : 0.16) * Math.max(0, -x * sign),
        ),
      };
    },
  );
  const weights = (x, y) => {
    if (y < 1.3) return blend(end, base, smooth(1.073, 1.244, y));
    const attached = (1 - smooth(0.108, 0.26, abs(x))) * smooth(1.33, 1.48, y);
    return blend(base, "chest", clamp(attached + 0.22 * smooth(1.49, 1.55, y)));
  };
  if (fit) fit.sleeve(shape, rows, base, sign, weights);
  else add(null, "sweater", shape, weights);
}

function shorts(add, low, side, sign, pro) {
  const levels = [
    [0.642, 0.092, 0.108, 0.008],
    [0.626, 0.11, 0.135, 0.006],
    [0.631, 0.119, 0.141, 0.006],
    [0.64, 0.121, 0.14, 0.006],
    [0.665, 0.117, 0.137, 0.006],
    [0.704, 0.118, 0.135, 0.003],
    [0.753, 0.12, 0.138, 0],
    [0.795, 0.117, 0.14, -0.002],
    [0.846, 0.116, 0.145, -0.005],
    [0.892, 0.112, 0.148, -0.008],
    [0.931, 0.105, 0.139, -0.01],
    [0.981, 0.097, 0.132, -0.006],
    [1.031, 0.089, 0.12, 0],
    [1.064, 0.077, 0.104, 0],
  ];
  const geo = loft(
    low ? levels : refine(levels, pro ? 4 : 2),
    low ? 14 : pro ? 48 : 32,
    ([y, w, d, z], t) => {
      const a = (t - 0.5) * tau + (sign * Math.PI) / 2;
      const wave = wrinkle(a, y);
      const pinch = 0.003 * sin(112 * y + 3 * sin(a * 2)) + 0.004 * wave;
      const front = cos(a);
      const hem = 1 - smooth(0.64, 0.77, y);
      return {
        xyz: [
          sign * (0.11 - 0.009 * smooth(0.85, 1, y)) +
            pow(sin(a), 0.79) * (w + pinch),
          y - 0.021 * front * hem + 0.0035 * wave,
          z + pow(front, 0.8) * (d + pinch),
        ],
        st: [
          (1564 + t * 472) / 2048,
          (1043 + 986 * along(1.064, 0.626, y)) / 2048,
        ],
        shade: shade(wave, 0.96 - 0.3 * smooth(0.83, 0.96, y)),
      };
    },
  );
  add(null, "sweater", geo, (_, y) =>
    blend(`thigh${side}`, "pelvis", smooth(0.838, 1.03, y)),
  );
}

function sock(add, low, side, sign, pro) {
  const levels = [
    [0.117, 0.035, 0.04, -0.002],
    [0.155, 0.045, 0.05, -0.002],
    [0.185, 0.048, 0.056, 0.003],
    [0.208, 0.054, 0.058, 0.003],
    [0.24, 0.058, 0.066, 0.004],
    [0.267, 0.064, 0.072, 0.006],
    [0.31, 0.072, 0.083, 0.004],
    [0.363, 0.078, 0.09, 0.001],
    [0.418, 0.08, 0.093, 0.002],
    [0.467, 0.079, 0.095, 0.006],
    [0.505, 0.081, 0.099, 0.007],
    [0.55, 0.086, 0.104, 0.008],
    [0.584, 0.084, 0.098, 0.006],
    [0.62, 0.079, 0.088, 0],
    [0.673, 0.085, 0.092, 0],
    [0.734, 0.088, 0.093, 0],
  ];
  const geo = loft(
    low ? levels : refine(levels, pro ? 3 : 2),
    low ? 12 : pro ? 44 : 28,
    ([y, w, d, z], t) => {
      const a = (t - 0.5) * tau;
      const front = cos(a);
      const wave = wrinkle(a, y);
      const stretch = 1 - smooth(0.24, 0.49, y);
      const crease = stretch * sin(y * 137 + 2 * sin(a * 2 + 1.5)) + 0.7 * wave;
      const r = 0.0026 * crease;
      return {
        xyz: [
          sign * 0.11 + sin(a) * (w + r),
          y + 0.003 * wave * stretch,
          z + pow(front, 0.86) * (d + r),
        ],
        st: [
          (1036 + 504 * t) / 2048,
          (1043 + 986 * along(0.734, 0.117, y)) / 2048,
        ],
        shade: shade(
          crease,
          0.98 -
            0.35 * smooth(0.578, 0.676, y) -
            0.24 * (1 - smooth(0.18, 0.22, y)),
        ),
      };
    },
  );
  add(null, "sweater", geo, (_, y, z) => {
    const knee = smooth(0.472, 0.657, y - 0.074 * z);
    if (y > 0.36) return blend(`shin${side}`, `thigh${side}`, knee);
    return blend(`foot${side}`, `shin${side}`, smooth(0.15, 0.248, y));
  });
}

export function sweater(add, low, goalie, style) {
  const fit = shirt(add, low, goalie, style);
  const saddle = [
    [0.834, 0.006, 0.01],
    [0.845, 0.077, 0.074],
    [0.873, 0.141, 0.121],
    [0.918, 0.185, 0.143],
    [0.99, 0.199, 0.14],
    [1.049, 0.188, 0.127],
  ];
  add(
    "pelvis",
    "black",
    loft(saddle, low ? 14 : 30, ([y, w, d], t) => ({
      xyz: [w * sin(tau * t), y - 1.01, d * cos(tau * t) - 0.007],
    })),
  );
  for (const [side, sign] of [
    ["L", 1],
    ["R", -1],
  ]) {
    const pro = !low && style === "pro";
    sleeve(add, low, goalie, side, sign, pro, fit);
    shorts(add, low, side, sign, pro);
    sock(add, low, side, sign, pro);
  }
  fit?.finish(add);
}
