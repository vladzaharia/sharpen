import { cushion, stitching, tau } from "./alternate-gear-shapes.mjs";
import { loft, mix, ring, samples, shell, sweep } from "./gear-geometry.mjs";

const bell = (x, s) => Math.exp(-((x / s) ** 2));
const joined = (path) => [
  ...path
    .slice(1)
    .toReversed()
    .map(([x, y, z]) => [-x, y, z]),
  ...path,
];
const jaw = [
  // Height, half-width, forward and rear depths, nose and lip relief.
  [-117, 28, 78, 26, 0, 0.52],
  [-109, 48, 90, -15, 0, 0.88],
  [-97, 62, 88, -37, 0, 0.89],
  [-86, 66, 87.1, -54, 0, 0.89],
  [-81, 67, 87.5, -58, 3, 0.9],
  [-77, 68, 88, -62, 1, 0.89],
  [-74, 69, 88.4, -66, 3, 0.92],
  [-63, 72, 90, -76, 1, 0.88],
  [-57, 74, 91, -83, 13, 0.82],
  [-51, 75, 91, -87, 17, 0.99],
  [-44, 77, 92, -89, 15, 1],
  [-32, 79, 93, -92, 11, 0.98],
  [-23, 80, 92, -97, 10, 0.89],
  [-17, 80, 93, -101, 8, 0.8],
  [-10, 80, 96, -104, 6, 0.94],
  [-6, 81, 97, -105, 5, 1],
  [4, 82, 98, -105, 2, 0.91],
  [21, 82, 96, -104, 0, 0.74],
  [56, 74, 83, -89, 0, 0.61],
];

function line(table, y) {
  const i = table.findIndex((v) => v[0] >= y);
  if (i < 0) return table.at(-1);
  if (!i) return table[0];
  const a = table[i - 1],
    b = table[i];
  return a.map((x, j) => mix(x, b[j], (y - a[0]) / (b[0] - a[0])));
}

function face(put, both, low) {
  function surface(x, y, offset = 0, rear = false) {
    const [, width, front, back, detail, shade] = line(jaw, y);
    const z =
      (front +
        back +
        (front - back) *
          Math.sqrt(Math.max(0, 1 - (x / width) ** 2)) *
          (rear ? -1 : 1)) *
      0.5;
    const u = Math.abs(x);
    const socket = bell(u - 32, 20) * bell(y + 18, 8);
    const cheek = bell(u - 41, 21) * bell(y + 35, 12);
    const brow = bell(u - 29, 23) * bell(y + 7, 7);
    const nose = bell(u - 10, 4) * bell(y + 57, 4.7);
    const lip = bell(u, 20) * bell(y + 77, 3.2);
    const end =
      detail * bell(x, y < -64 ? 21 : 12) +
      3.9 * cheek +
      3 * brow +
      6.2 * nose -
      5.9 * socket;
    if (rear) return [x, y + 15 * bell(y + 113, 22), z, 0.54 * shade];
    return [
      x,
      y,
      z + offset + end,
      shade * (1 - 0.63 * socket - 0.53 * lip - 0.5 * nose),
    ];
  }
  put(
    "skin",
    loft(
      jaw
        .filter((_, i) => !low || [0, 2, 4, 7, 9, 11, 13, 15, 18].includes(i))
        .map(([y, r]) =>
          ring(low ? 14 : 44, (a) =>
            surface(r * Math.sin(a), y, 0, Math.cos(a) < 0),
          ),
        ),
      true,
      true,
    ),
  );
  const at = (x, y, d) => surface(x, y, d).slice(0, 3);
  if (low) {
    both(
      "hide",
      sweep([at(14, -18, 3), at(30, -18, 4), at(47, -16, 3)], 3.1, 4),
    );
    both("hide", sweep([at(11, -9, 3), at(31, -5, 3), at(49, -7, 3)], 3.7, 4));
    both(
      "skin",
      sweep(
        [
          [0, -77, 92, 1, 0.14],
          [14, -77, 89, 0.74, 0.14],
          [22, -78, 85, 0.41, 0.2],
        ],
        1.4,
        4,
      ),
    );
  } else {
    const edge = (t) => Math.sin(Math.PI * t) ** 0.64;
    const eye = (x, t, d) => at(15 + 33 * x, -19 + 2 * x + edge(x) * t, d);
    both(
      "white",
      loft(
        samples(3, (j) =>
          samples(13, (i) => [
            ...eye(mix(0.01, 0.99, i / 12), 4.4 * (j - 1), 1.5),
            j === 2 ? 0.12 : 0.285,
          ]),
        ),
        false,
      ),
    );
    both(
      "hide",
      loft(
        samples(3, (j) =>
          samples(11, (i) => [
            ...eye(
              0.32 + (0.36 * i) / 10,
              (j - 1) * (4.55 - 4 * (i / 5 - 1) ** 4),
              2.6,
            ),
            0.54,
          ]),
        ),
        false,
      ),
    );
    both(
      "hide",
      sweep(
        samples(9, (i) => [...eye(i / 8, 4.3, 2.9), 0.37 + 0.72 * edge(i / 8)]),
        1.05,
        5,
      ),
    );
    both(
      "hide",
      sweep(
        [
          [...at(11, -8, 1), 0.49],
          [...at(20, -6, 1), 1],
          [...at(33, -4, 1), 0.86],
          [...at(45, -5, 1), 0.64],
          [...at(54, -9, 1), 0.1],
        ],
        3.85,
        7,
        [0, 1, 0],
        2.6,
        0.78,
        true,
      ),
    );
    both(
      "skin",
      sweep(
        samples(7, (i) => [
          ...at(4 * i, -77.4 + 0.8 * bell(i - 2, 1.5), 1.42),
          1.32 - 0.17 * i,
          0.13,
        ]),
        1.15,
        6,
      ),
    );
    both("skin", cushion([74, -30, 2], [13, 28, 17], 12));
  }
}

// Seven broad padded rolls cross the crown from brow to nape.
function leatherCap(put, both, low) {
  const top = (u, t, r = 0) => [
    (91 + r) * Math.sin(u),
    8 + (110 + r) * Math.cos(u) * Math.sin(t),
    -6 + (111 + r) * Math.cos(u) * Math.cos(t),
  ];
  const onCap = (u, b, r = 0) =>
    top(
      u,
      mix(0.15 - 0.44 * Math.sin(u) ** 2, 3.63 + 0.34 * Math.sin(u) ** 2, b),
      r,
    );
  const n = low ? 7 : 15;
  const dome = (a, b, offset) =>
    loft(
      samples(n + 1, (i) =>
        samples(offset.length, (j) =>
          onCap(
            mix(a, b, j / (offset.length - 1)),
            i / n,
            offset[j] * (i === 0 || i === n ? 0.64 : 1),
          ),
        ),
      ),
      false,
    );
  put(
    "hide",
    dome(
      -1.54,
      1.54,
      samples(low ? 13 : 29, () => 0),
    ),
  );
  for (let i = -3; i <= 3; i++) {
    const q = i * 0.38;
    const raised = low ? [2, 12, 2] : [2, 9, 12, 13, 12, 9, 2];
    put(i ? "saddle" : "team", dome(q - 0.178, q + 0.178, raised));
  }
  const edge = samples(low ? 7 : 17, (i) =>
    onCap((1.29 * i) / (low ? 6 : 16), 0, 5),
  );
  put("hide", sweep(joined(edge), 14, low ? 5 : 10, [0, 1, 0], 9, 0.63, true));
  if (!low) {
    put(
      "suede",
      sweep(
        joined(edge).map(([x, y, z]) => [x, y - 10, z + 4]),
        3,
        7,
      ),
    );
    for (const u of [0.23, 0.56, 0.94]) {
      const seam = samples(25, (i) => onCap(u, i / 24, u === 0.23 ? 12 : 6));
      if (u === 0.23) both("cream", sweep(seam, 2.1, 6));
      else stitching(both, seam, 11, 0.87, "suede");
    }
    const binding = samples(18, (i) => onCap((1.26 * i) / 17, 1, 5));
    put("hide", sweep(joined(binding), 11, 9, [0, 1, 0], 7, 0.59, true));
    const lacing = samples(9, (i) =>
      onCap(i % 2 ? 0.15 : -0.15, 0.73 + 0.029 * i, 16),
    );
    put("cream", sweep(lacing, 2.35, 6));
    for (const i of [0, 1, 2]) {
      const p = onCap(0.5 + i * 0.29, 0.04, 13);
      both("steel", cushion(p, [3.9, 3.9, 3.9], 8));
    }
  }
  both("hide", cushion([84, 0, -10], [13, 66, 61], low ? 8 : 16, 0.74));
  both("saddle", cushion([89, -3, -8], [14, 60, 55], low ? 8 : 16));
  const strap = [
    [0, -122, 55],
    [29, -118, 52],
    [51, -109, 45],
    [67, -89, 33],
    [80, -63, 18],
    [89, -37, 6],
  ];
  put("hide", sweep(joined(strap), 11, low ? 5 : 9, [0, 0, 1], 3, 0.58));
  if (!low) {
    const flap = samples(21, (i) => [
      99,
      -6 + 48 * Math.cos((tau * i) / 20),
      -5 + 43 * Math.sin((tau * i) / 20),
    ]);
    stitching(both, flap, 10, 0.94, "cream");
    for (const [y, z] of [
      [-34, -8],
      [-8, -8],
      [5, -21],
      [5, 5],
      [-22, 5],
      [-22, -21],
    ]) {
      both(
        "hide",
        sweep(
          [
            [97, y, z],
            [104, y, z],
          ],
          4.9,
          8,
          [0, 1, 0],
          4.9,
          1,
          true,
        ),
      );
    }
    both(
      "steel",
      sweep(
        [
          [82, -65, 6],
          [82, -61, 31],
        ],
        3.5,
        7,
        [0, 1, 0],
        5,
        0.58,
        true,
      ),
    );
    both(
      "suede",
      sweep(
        [
          [79, -67, 20],
          [72, -82, 29],
        ],
        11,
        8,
        [0, 0, 1],
        4,
        0.61,
        true,
      ),
    );
  }
}

function keeperMask(put, both, low) {
  // A shaped, hand-painted shell. Openings in the mask expose the same
  // eyes as the skater. The rims and vents lie on the curved surface.
  const mold = [
    [-135, 36, 95, 52, 1],
    [-122, 65, 111, 31, 2],
    [-92, 81, 105, 4, 4],
    [-73, 86, 106, -7, 7],
    [-53, 92, 107, -15, 22],
    [-34, 95, 106, -24, 15],
    [-18, 96, 105, -29, 11],
    [2, 97, 111, -28, 5],
    [19, 96, 112, -25, 3],
    [45, 92, 107, -13, 1],
    [61, 77, 105, 5, 0],
  ];
  const mask = (u, y, d = 0) => {
    const [, w, front, side, ridge] = line(mold, y);
    const a = 1.65 * u;
    return [
      (w + d) * Math.sin(a),
      y,
      side + (front - side + d) * Math.cos(a) + ridge * bell(u, 0.085),
    ];
  };
  const open = (u, k) => {
    const r = (Math.abs(u) - 1 / 15) * 3;
    return (
      -18 +
      (r > 0 && r < 1 ? k * 16 * Math.sin(Math.PI * r) ** 0.57 + 3 * r : 0)
    );
  };
  const chain = (u, y, d = 0) => [...mask(u, y, d), y < -80 ? 0.78 : 1];
  const rows = (seq, k) =>
    loft(
      seq.map((y) =>
        samples(low ? 13 : 31, (i) => {
          const u = (2 * i) / (low ? 12 : 30) - 1;
          return chain(u, y ?? open(u, k));
        }),
      ),
      false,
    );
  put(
    "cream",
    rows(
      low ? [-135, -92, -53, null] : [-135, -122, -92, -73, -53, -38, null],
      -1,
    ),
  );
  put("cream", rows(low ? [null, 18, 61] : [null, 6, 19, 45, 61], 1));
  put(
    "hide",
    sweep(
      joined([
        [0, 6, -123],
        [35, 5, -115],
        [68, 4, -88],
        [87, 4, -57],
        [94, 4, -27],
        [94, 4, -10],
      ]),
      12,
      low ? 5 : 8,
      [0, 1, 0],
      4,
      0.51,
    ),
  );
  put(
    "hide",
    sweep(
      joined([
        [0, -43, -106],
        [36, -39, -101],
        [61, -38, -85],
        [84, -31, -52],
        [94, -26, -19],
        [94, -24, -8],
      ]),
      12,
      low ? 5 : 8,
      [0, 1, 0],
      3.7,
      0.6,
    ),
  );
  const rim = mold.map(([y]) => mask(1, y));
  both(
    "cream",
    loft([rim, rim.map(([x, y, z]) => [0.77 * x, y, z + 10, 0.7])], false),
  );
  both("hide", sweep(rim, 3, low ? 4 : 7));
  if (!low) {
    for (const k of [-1, 1]) {
      const edge = samples(15, (i) => {
        const u = mix(1 / 15, 0.4, i / 14);
        return mask(u, open(u, k), 1.3);
      });
      both("cream", sweep(edge, 2.75, 7));
    }
    for (const u of [-0.105, 0, 0.105]) {
      put(
        "hide",
        sweep(
          [mask(u, -114, 0.8), mask(u, -104, 0.8), mask(u, -97, 0.8)],
          3,
          8,
          [1, 0, 0],
          4,
          0.74,
          true,
        ),
      );
    }
    for (const [u, y, r] of [
      [0.13, -64, 3.6],
      [0.105, -78, 4.3],
      [0.2, -79, 4.9],
      [0.31, -80, 5.6],
      [0.41, -72, 5.4],
      [0.24, -94, 4.8],
      [0.49, -55, 6],
      [0.58, -45, 5.7],
      [0.67, -34, 5.6],
      [0.49, 21, 5.2],
      [0.6, 16, 5.1],
    ]) {
      both(
        "hide",
        sweep([mask(u, y, -4), mask(u, y, 1.9)], r, 9, [0, 1, 0], r, 1, true),
      );
    }
    for (const y of [-31, 6])
      both(
        "steel",
        sweep(
          [mask(0.93, y, -8), mask(0.93, y, 4)],
          5.9,
          10,
          [0, 1, 0],
          5.9,
          1,
          true,
        ),
      );
  }
  for (const [paint, a, b] of [
    ["team", 0.53, 0.65],
    ["trim", 0.68, 0.72],
  ]) {
    if (low && paint === "trim") continue;
    const pair = (u, t) => mask(u, mix(-99, 46, t) + 10 * u, low ? 6 : 3);
    both(
      paint,
      loft(
        samples(low ? 5 : 11, (i) => {
          const t = i / (low ? 4 : 10);
          const shift = 0.26 * Math.sin(Math.PI * t);
          return [pair(a + shift, t), pair(b + shift, t)];
        }),
        false,
      ),
    );
  }
}

export function vintageHelmet(put, both, low, goalie) {
  face(put, both, low);
  if (goalie) {
    put(
      "hide",
      shell(
        [
          [-13, 76, 52, -109, 0.69],
          [21, 86, 62, -118],
          [48, 84, 70, -121],
          [67, 83, 79, -116],
          [94, 71, 69, -103],
          [113, 51, 45, -81],
          [126, 22, 11, -47],
        ],
        low ? 10 : 20,
      ),
    );
    keeperMask(put, both, low);
  } else leatherCap(put, both, low);
}
