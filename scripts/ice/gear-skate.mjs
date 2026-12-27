import {
  loft,
  mix,
  pad,
  reflect,
  ring,
  round,
  samples,
  shell,
  sweep,
} from "./gear-geometry.mjs";

// Heel to toe the steel has a long flat contact patch and a short rocker.
// Holders are wider where they rivet to the boot, clear in the middle.
function holder(put, low, goalie) {
  const z = goalie
    ? [-105, -101, -95, -65, 130, 176, 196, 201]
    : [-99, -96, -91, -65, 130, 161, 180, 196, 202, 204];
  const rise = (v) =>
    (Math.max(0, -v - 65) / 34) ** 2 * 8 +
    (Math.max(0, v - 130) / 74) ** 2 * 17;
  function rail(lower, upper, width, shade) {
    return loft(
      z.map((v, i) => {
        const rocker = rise(v);
        const end = i === 0 || i === z.length - 1;
        return ring(low ? 4 : 8, (a) => {
          const t = 0.5 - round(Math.cos(a), 0.38) * 0.5;
          const y = mix(lower + rocker, upper + 0.65 * rocker, t);
          return [
            width * round(Math.sin(a), 0.38) * (end ? 0.65 : 1),
            y + (end ? 1.8 * (1 - 2 * t) : 0),
            v,
            mix(shade, 1, t),
          ];
        });
      }),
      true,
      true,
    );
  }
  put("steel", rail(-120, -97, goalie ? 2.4 : 1.75, 0.7));
  put("white", rail(-107, -90, 10, 0.71));
  put(
    "white",
    shell(
      [
        [-98, 10, -34, -98],
        [-85, 16, -25, -92],
        [-64, 22, -9, -80],
        [-50, 31, 13, -85],
        [-40, 33, 18, -90],
      ],
      low ? 6 : 12,
      0.57,
    ),
  );
  put(
    "white",
    shell(
      [
        [-97, 10, 151, 110],
        [-89, 13, 196, 104],
        [-75, 21, 185, 97],
        [-67, 32, 188, 83],
        [-57, 40, 193, 74],
      ],
      low ? 6 : 12,
      0.55,
    ),
  );
  if (!low) {
    put(
      "black",
      sweep(
        [
          [0, -94, -66],
          [0, -70, -57],
          [0, -63, -45],
        ],
        10,
        7,
        [1, 0, 0],
        5,
        0.52,
        true,
      ),
    );
    put(
      "leather",
      sweep(
        [
          [0, -94, -27],
          [0, -80, -24],
          [0, -75, -18],
          [0, -76, -8],
        ],
        8,
        7,
        [1, 0, 0],
        4,
        0.67,
        true,
      ),
    );
  }
  if (goalie) {
    put(
      "white",
      shell(
        [
          [-96, 9, 128, -37],
          [-66, 24, 118, -26],
          [-50, 25, 101, -8],
        ],
        low ? 6 : 12,
        0.59,
      ),
    );
  } else {
    put(
      "white",
      sweep(
        [
          [0, -61, -18],
          [0, -69, 28],
          [0, -75, 74],
          [0, -76, 129],
        ],
        9,
        low ? 4 : 8,
        [1, 0, 0],
        5.1,
        0.5,
      ),
    );
    put(
      "white",
      sweep(
        [
          [0, -99, 29],
          [0, -71, 55],
        ],
        9,
        low ? 4 : 8,
        [1, 0, 0],
        5,
        0.48,
      ),
    );
  }
}

// Horizontal sections run up the boot: sole, carbon quarter, padded collar.
const boot = [
  [-62, 42, 196, -89],
  [-59, 49, 205, -96],
  [-53, 53, 210, -98],
  [-38, 55, 212, -98],
  [-21, 61, 208, -96],
  [-13, 62, 200, -95],
  [-8, 62, 188, -93],
  [-5, 62, 161, -92],
  [-1, 62, 136, -91],
  [5, 62, 122, -90],
  [14, 63, 107, -89],
  [26, 65, 93, -89],
  [40, 67, 80, -89],
  [62, 68, 73, -88],
  [90, 70, 74, -89],
  [108, 70, 78, -87],
  [113, 65, 69, -77],
];
const lift = (y, z) =>
  y +
  20 *
    Math.min(1, Math.max(0, (110 - z) / 146)) *
    Math.min(1, Math.max(0, (95 - y) / 137));
function upper(put, both, low, goalie, detail) {
  // The panel boundaries meet on shared curves, including the tiny welt.
  // Keeping these flush matters on the distant model as the camera moves.
  const line = [
    84, 64, 31, -4, -22, -35, -43, -44, -40, -36, -27, -17, -2, 17, 24,
  ];
  const levels = line
    .map((_, i) => i + 1)
    .filter((i) => !low || [1, 3, 5, 7, 8, 10, 12, 14, 15].includes(i));
  const angle = (i, offset) => {
    const [, , f, b] = boot[i];
    return Math.acos(
      round((2 * (line[i - 1] + offset) - f - b) / (f - b), 1.5),
    );
  };
  function point(i, a, rise = 0) {
    const [y, r, f, b] = boot[i];
    const z =
      (f + b) / 2 + ((f - b + 2 * rise) * round(Math.cos(a), 2 / 3)) / 2;
    const shade = i === 1 || i === 15 ? 0.55 : 1;
    return [(r + rise) * round(Math.sin(a), 2 / 3), lift(y, z), z, shade];
  }
  function band(from, to, steps, rows = levels) {
    return loft(
      rows.map((i) =>
        samples(steps + 1, (j) => point(i, mix(from(i), to(i), j / steps))),
      ),
      false,
    );
  }
  const edge = (i) => 1.1 - Math.min(i, 9) * 0.028;
  const front = (rows) =>
    band((i) => -edge(i), edge, low ? 4 : detail ? 20 : 10, rows);
  put("rubber", front(levels.filter((i) => i <= 8)));
  put("leather", front(levels.filter((i) => i >= 8)));
  both(
    "leather",
    band(edge, (i) => angle(i, 7), low ? 3 : detail ? 14 : 7),
  );
  both(
    "shell",
    band(
      (i) => angle(i, 7),
      (i) => angle(i, 0),
      1,
    ),
  );
  both(
    "white",
    band(
      (i) => angle(i, 0),
      (i) => angle(i, -19),
      1,
    ),
  );
  put(
    "black",
    band(
      (i) => angle(i, -19),
      (i) => 2 * Math.PI - angle(i, -19),
      low ? 6 : detail ? 26 : 14,
    ),
  );
  // Bound sole and the black collar overlap the perimeter of the upper.
  const profile = (indices, extra) =>
    loft(
      indices.map((i) =>
        ring(low ? 16 : detail ? 48 : 28, (a) => point(i, a, extra)),
      ),
      true,
      true,
    );
  put("rubber", profile([0, 1, 2], 1.6));
  put("black", profile([14, 15, 16], 1.6));
  if (!goalie) {
    put(
      "leather",
      sweep(
        [
          [0, 77, -72, 0.77],
          [0, 112, -73],
          [0, 151, -79],
          [0, 168, -83, 0.86],
          [0, 172, -83, 0.68],
        ],
        43,
        low ? 6 : 14,
        [1, 0, 0],
        14,
        0.54,
        true,
      ),
    );
    if (!low) {
      put("black", pad([0, 104, -85], [0, 166, -95], 34, 6, [1, 0, 0], 12));
      put(
        "steel",
        sweep(
          [
            [0, 111, -90, 0.38],
            [0, 149, -100],
            [0, 153, -101, 0.8],
          ],
          12,
          8,
          [1, 0, 0],
          1.5,
          0.6,
          true,
        ),
      );
    }
  }
  if (!low) {
    detail?.quarter(put, both, { levels, point, angle, edge, goalie });
    const seam = (rows, at, width) =>
      both(
        "black",
        sweep(
          rows.map((i) => point(i, at(i), 0.9).slice(0, 3)),
          width,
          6,
        ),
      );
    seam(levels, (i) => angle(i, 10), 2.1);
    seam(
      levels.filter((i) => i <= 8),
      edge,
      1.9,
    );
    seam(
      levels.filter((i) => i > 5),
      (i) => edge(i) + 0.11,
      2.4,
    );
    for (const [y, z, x] of [
      [-47, -31, 27],
      [-62, 122, 36],
      [-62, 164, 34],
    ]) {
      both(
        "steel",
        sweep(
          [
            [x, y + 5, z],
            [x, y - 3, z],
          ],
          3,
          7,
          [1, 0, 0],
          3,
          1,
          true,
        ),
      );
    }
  }
}

function laces(put, both, low, detail) {
  const rows = [
    [143, 1, 37],
    [126, 6, 36],
    [108, 14, 36],
    [96, 25, 36],
    [85, 38, 37],
    [78, 52, 38],
    [75, 68, 40],
    [75, 84, 41],
    [78, 100, 42],
  ];
  // Felt tongue. The rounded crest sits proud of the top eyelets.
  const path = [
    ...rows.map(([z, y, w]) => [0, y, z - 6, w / 48]),
    [0, 134, 79, 1],
    [0, 156, 85, 0.98],
    [0, 170, 87, 0.84],
    [0, 175, 88, 0.66],
  ];
  put(
    "black",
    sweep(
      path.filter((_, i) => !low || i % 2 === 0),
      49,
      low ? 6 : 16,
      [1, 0, 0],
      11,
      0.43,
      true,
    ),
  );
  const point = (i, x, dist) => {
    const [z, y] = rows[i];
    const first = rows[Math.max(0, i - 1)],
      last = rows[Math.min(rows.length - 1, i + 1)];
    const dz = last[0] - first[0],
      dy = last[1] - first[1],
      d = Math.hypot(dy, dz);
    return [x, y - (dist * dz) / d, z + (dist * dy) / d];
  };
  if (!low) {
    detail?.tongue(put, both, rows, point);
    put("leather", pad([0, 117, 89], [0, 162, 98], 38, 5, [1, 0, 0]));
    put("steel", pad([0, 145, 99], [0, 152, 100], 29, 2, [1, 0, 0], 8, 2));
    both(
      "steel",
      sweep(
        [point(8, 42, 1), point(8, 42, 5)],
        6.6,
        8,
        [1, 0, 0],
        6.6,
        1,
        true,
      ),
    );
    both(
      "black",
      sweep(
        rows.map(([, , w], i) => point(i, w, -4)),
        11,
        8,
        [1, 0, 0],
        8,
        0.57,
        true,
      ),
    );
  }
  // Each lace crosses the tongue to the opposite eyelet on the next row.
  for (let i = 0; i < rows.length - 1; i++) {
    const [z, y, w] = rows[i],
      [z2, y2, w2] = rows[i + 1];
    if (low && i % 2 === 1) continue;
    if (!low)
      both(
        "steel",
        sweep(
          [point(i, w, 1), point(i, w, 5)],
          6.6,
          8,
          [1, 0, 0],
          6.6,
          1,
          true,
        ),
      );
    for (const s of [-1, 1]) {
      const count = low ? 3 : detail ? 9 : 6;
      const cord = samples(count, (k) => {
        const t = k / (count - 1),
          bulge = (s > 0 ? 12 : 8) * Math.sin(t * Math.PI) ** 0.6;
        const q = point(i + 1, -s * w2, (low ? 1 : 4) + bulge);
        return point(i, s * w, (low ? 1 : 4) + bulge).map((v, j) =>
          mix(v, q[j], t),
        );
      });
      put(
        "white",
        sweep(
          cord,
          low ? 6 : 4.9,
          low ? 4 : detail ? 9 : 6,
          [0, y2 - y, z2 - z],
          low ? 3 : 2,
          0.55,
        ),
      );
    }
  }
}

export function skate(put, low, goalie, detail) {
  const both = (mat, g) => {
    // The right-foot sink mirrors its input in place.
    const opposite = reflect(g.clone());
    put(mat, g);
    put(mat, opposite);
  };
  holder(put, low, goalie);
  upper(put, both, low, goalie, detail);
  laces(put, both, low, detail);
  detail?.runner(put, both, goalie);
}
