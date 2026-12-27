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

const rad = Math.PI / 180;
const bell = (x, center, width) => Math.exp(-(((x - center) / width) ** 2));

function head(add, low) {
  // A neutral set of planes behind the cage. Darken the orbits under the brow.
  const face = [
    // Height, half-width, face and nape depths, nose or lip relief, shadow.
    [-114, 22, 78, 32, 0, 0.44],
    [-105, 46, 88, -19, 1, 0.73],
    [-96, 59, 87, -36, 0, 0.65],
    [-88, 64, 86, -50, -1, 0.73],
    [-82, 66, 87, -57, 4, 0.78],
    [-79, 67, 87, -61, 2, 0.74],
    [-76, 68, 88, -65, 4, 0.81],
    [-70, 70, 89, -70, 1, 0.76],
    [-61, 72, 90, -79, 2, 0.69],
    [-56, 73, 90, -84, 13, 0.66],
    [-52, 74, 90, -87, 19, 0.92],
    [-47, 76, 90, -89, 18, 0.98],
    [-36, 79, 91, -96, 14, 0.93],
    [-27, 80, 92, -101, 9, 0.74],
    [-19, 79, 92, -103, 9, 0.45],
    [-13, 79, 93, -104, 6, 0.59],
    [-7, 80, 98, -104, 3, 0.86],
    [8, 82, 99, -103, 0, 0.72],
    [63, 77, 90, -84, 0, 0.37],
  ];
  add(
    "head",
    "skin",
    loft(
      face
        .filter((_, i) => !low || [0, 2, 7, 10, 13, 14, 16, 18].includes(i))
        .map(([y, r, front, back, detail, value]) =>
          ring(low ? 12 : 40, (a) => {
            const sin = Math.sin(a),
              cos = Math.cos(a);
            const x = r * sin,
              u = Math.abs(x);
            const z = (front + back + (front - back) * round(cos, 0.9)) / 2;
            const mouth = bell(y, -79, 3) * bell(u, 0, 23);
            const socket = bell(u, 32, 21) * bell(y, -17, 10);
            const orbit = bell(u, 33, 15) * bell(y, -16, 5);
            const nose = bell(u, 10, 5) * bell(y, -56, 4);
            const cheek = bell(u, 38, 18) * bell(y, -34, 12);
            const jaw = bell(y, -109, 26) * Math.max(0, 1 - cos) * 14;
            const relief =
              detail * bell(x, 0, y < -63 ? 21 : 12) +
              3 * cheek +
              5 * nose -
              6 * socket;
            const shade =
              1 - 0.47 * socket - 0.4 * orbit - 0.85 * mouth - 0.53 * nose;
            return [
              x,
              y + jaw + 1.4 * mouth,
              z + (z > 0 ? relief : 0),
              value * (z > 0 ? Math.max(0.09, shade) : 0.65),
            ];
          }),
        ),
      true,
      true,
    ),
  );
  if (!low) {
    for (const side of [-1, 1]) {
      // A lip seam, a shaded eye opening and brow. No individual features.
      add(
        "head",
        "skin",
        sweep(
          [
            [0, -77.8, 89.4, 1, 0.16],
            [10 * side, -78.6, 88.4, 0.96, 0.13],
            [19 * side, -78.7, 85, 0.55, 0.19],
            [24 * side, -79, 82.4, 0.16, 0.38],
          ],
          0.9,
          4,
        ),
      );
      add(
        "head",
        "white",
        sweep(
          [
            [13 * side, -20, 90, 0.18, 0.034],
            [22 * side, -18, 86, 0.68, 0.15],
            [26 * side, -18, 85.2, 0.88, 0.123],
            [28 * side, -18, 84.4, 0.95, 0.013],
            [31 * side, -18, 82.4, 1, 0.007],
            [35 * side, -18, 80, 0.93, 0.014],
            [37 * side, -18, 79.4, 0.85, 0.114],
            [40 * side, -18, 78, 0.7, 0.126],
            [48 * side, -18, 71, 0.15, 0.039],
          ],
          4.25,
          8,
          [0, 1, 0],
          2.5,
        ),
      );
      add(
        "head",
        "skin",
        sweep(
          [
            [12 * side, -10, 98, 0.4, 0.35],
            [23 * side, -8, 96, 1, 0.24],
            [34 * side, -6.5, 91, 0.93, 0.26],
            [44 * side, -6, 85, 0.75, 0.28],
            [53 * side, -9, 76, 0.16, 0.41],
          ],
          2.6,
          6,
          [0, 1, 0],
          2.1,
        ),
      );
    }
  }
  // Nape and close-fitting neck guard follow the neck separately from the helmet.
  add(
    "neck",
    "skin",
    shell(
      [
        [-51, 68, 56, -75, 0.8],
        [-24, 62, 48, -74, 0.88],
        [35, 62, 33, -83, 0.52],
        [74, 71, 27, -91, 0.27],
      ],
      low ? 9 : 22,
    ),
  );
  add(
    "neck",
    "black",
    shell(
      [
        [-107, 85, 82, -90],
        [-45, 82, 69, -85],
        [-38, 78, 67, -84],
        [-19, 74, 62, -82],
        [-15, 69, 56, -78, 0.68],
      ],
      low ? 9 : 20,
    ),
  );
  if (!low)
    add(
      "neck",
      "leather",
      shell(
        [
          [-25, 76, 64, -83],
          [-21, 74, 63, -82],
        ],
        20,
        1,
        false,
      ),
    );
}

// Yaw around the brow, elevation from the temples. The longitudinal channels
// are moulded into the crown itself, so they catch light as the head turns.
export function crown(yaw, elevation, lift = 0) {
  const a = yaw * rad,
    b = elevation * rad;
  const x = Math.cos(b) * 109 * round(Math.sin(a), 0.92);
  const z = Math.cos(b) * 133 * round(Math.cos(a), 0.92);
  const u = Math.abs(x);
  const ridge =
    (4.8 * bell(u, 32, 10) - 2 * bell(u, 18, 5) + 2 * bell(u, 75, 8)) *
    bell(z, 3, 109);
  const side = bell(Math.abs(yaw), 90, 48);
  const lip = 3 * side * bell(elevation, 30, 4);
  const r = lift + ridge + lip;
  return [
    x * (1 + r / 109),
    7 + (134 + r) * Math.sin(b),
    -8 + z * (1 + r / 133),
  ];
}

export function lowerEdge(angle) {
  const a = Math.abs(angle);
  return (
    9 -
    4 * bell(a, 63, 19) -
    11 * bell(a, 76, 8) -
    37 / (1 + Math.exp((106 - a) / 4))
  );
}

function lid(put, both, low, goalie, pro = false) {
  const n = low ? 18 : pro ? 92 : 44;
  const rim = (t, delta, lift, shade = 1) =>
    ring(n, (angle) => {
      const yaw = angle / rad - (angle > Math.PI ? 360 : 0);
      const lat = mix(lowerEdge(yaw) + delta, 88.8, t);
      return [...crown(yaw, lat, lift), shade];
    });
  const rows = low
    ? [rim(0, 0, 0)]
    : [rim(0, 0, -4, 0.52), rim(0, 0.4, 0), rim(0, 1.9, 1.3), rim(0, 4, 0)];
  for (const t of low
    ? [0.26, 0.5, 0.77, 1]
    : pro
      ? samples(24, (i) => mix(0.066, 1, i / 23))
      : [0.09, 0.15, 0.23, 0.3, 0.36, 0.43, 0.52, 0.62, 0.72, 0.81, 0.92, 1])
    rows.push(rim(t, 0, 0));
  put("shell", loft(rows, true, "end"));
  put("rubber", loft([rim(0, -3, -12, 0.57), rim(0, -2, -4), rim(0, 1, -3)]));
  // An inset with a return lip follows the curvature of the shell rather than
  // a flat sticker tangent to it. Angles in degrees.
  function port(a, b, w, h, tilt = 0) {
    const edge = (size, lift, shade) =>
      ring(low ? 6 : pro ? 18 : 10, (t) => {
        const x = round(Math.cos(t), 0.56) * size;
        const y = round(Math.sin(t), 0.56) * size;
        return [...crown(a + w * x, b + h * y + tilt * x, lift), shade];
      });
    if (!low)
      both(
        "shell",
        loft([edge(1.43, -2, 0.81), edge(1.16, 3.8, 1), edge(1, 3, 0.52)]),
      );
    both(
      "rubber",
      loft(
        [
          ...(low ? [edge(1.19, -8, 0.4)] : []),
          edge(1, low ? 1 : 3.1, 0.56),
          edge(0.61, low ? 0.5 : 2.7, 0.13),
        ],
        true,
        "end",
      ),
    );
  }
  port(46, 29, 15, 2.7, -0.8);
  port(88, 27, 19, 2.4, -2);
  if (!low) {
    port(129, 16, 11, 4, -1);
    port(49, 20, 10, 2.2, -0.6);
    port(37, 48, 6.5, 9, -1.4);
    port(114, 48, 12, 4, 3);
    port(155, 36, 8, 4);
    if (!goalie) port(149, 2, 14, 2.3, -1);
    if (!goalie) port(126, -9, 7, 4.2, -1);
    // Panel breaks run over the crown to the back adjuster.
    for (const path of [
      [
        [27, 11],
        [31, 17],
        [36, 26],
        [44, 35],
        [67, 37],
        [92, 37],
        [116, 33],
        [141, 26],
        [160, 24],
        [180, 23],
      ],
      [
        [68, -3],
        [67, 7],
        [68, 15],
        [69, 26],
        [72, 36],
        [81, 50],
        [94, 58],
        [122, 67],
        [156, 72],
        [180, 73],
      ],
      [
        [112, -22],
        [116, -18],
        [131, -15],
        [149, -12],
        [165, -10],
        [180, -10],
      ],
    ])
      both(
        "shell",
        sweep(
          path.map(([a, b]) => crown(a, b, 1)),
          2.1,
          5,
        ),
      );
    both(
      "leather",
      sweep(
        [
          [64, 9],
          [64, 15],
          [65, 20],
          [66, 25],
          [66, 32],
          [68, 37],
        ].map(([a, b]) => crown(a, b, 1.9)),
        0.83,
        4,
      ),
    );
    both(
      "rubber",
      sweep(
        [
          [156, -5],
          [168, -4],
          [180, -4],
        ].map(([a, b]) => crown(a, b, 1)),
        9,
        8,
        [0, 1, 0],
        3,
        0.5,
      ),
    );
    both(
      "leather",
      sweep(
        [
          [160, -5],
          [170, -4],
          [180, -4],
        ].map(([a, b]) => crown(a, b, 3)),
        6,
        8,
        [0, 1, 0],
        3,
        0.4,
      ),
    );
  }
  if (!goalie && !pro) {
    // Ear guards and the straps running from the lower rim to the chin cup.
    both(
      "leather",
      sweep(
        [
          [99, 20, 44],
          [102, 12, 21],
          [105, -9, 10],
          [102, -30, 6],
          [97, -52, -6],
          [95, -54, -24],
          [99, -35, -40],
          [102, -5, -39],
          [100, 10, -37],
        ],
        8,
        low ? 4 : 8,
        [1, 0, 0],
        11,
        0.7,
      ),
    );
    both(
      "black",
      sweep(
        [
          [98, -31, -69],
          [104, -40, -27],
          [107, -51, 14],
          [106, -58, 42],
        ],
        10,
        low ? 4 : 8,
        [0, 1, 0],
        3,
        0.42,
      ),
    );
    both(
      "black",
      sweep(
        [
          [97, -2, 34],
          [91, -43, 34],
          [83, -68, 34],
          [68, -87, 47],
          [49, -109, 59],
          [33, -121, 73],
          [0, -125, 76],
        ],
        7,
        low ? 4 : 8,
        [0, 0, 1],
        2.2,
        0.44,
      ),
    );
    if (!low) {
      both(
        "skin",
        sweep(
          [
            [78, -48, -5, 0.5, 0.48],
            [79, -37, -4],
            [80, -12, -4],
            [79, -4, -4, 0.5, 0.4],
          ],
          11,
          12,
          [1, 0, 0],
          17,
          1,
          true,
        ),
      );
      both(
        "shell",
        sweep(
          [
            [100, 23, 28],
            [104, 13, 12],
            [110, -6, 7],
            [108, -30, 4],
            [102, -49, -5],
          ],
          3.4,
          7,
        ),
      );
      both("rubber", pad([103, 18, 46], [105, -15, 42], 10, 7, [0, 0, 1]));
      for (const [x, y, z] of [
        [107, 0, 45],
        [108, -51, 14],
        [110, 24, 22],
        [106, -7, -49],
      ]) {
        both(
          "steel",
          sweep(
            [
              [x - 12, y, z],
              [x + 2, y, z],
              [x + 3, y, z, 0.75],
            ],
            5,
            8,
            [0, 1, 0],
            5,
            1,
            true,
          ),
        );
      }
    }
  }
}

function cage(put, both, low, goalie, pro = false) {
  // Centre height/depth, half-width, height/depth where the wire meets the side.
  const rows = goalie
    ? [
        [43, 125, 102, 31, 64],
        [16, 145, 100, 10, 67],
        [-29, 150, 97, -22, 68],
        [-63, 138, 90, -54, 71],
        [-89, 129, 84, -74, 74],
      ]
    : [
        [28, 124, 105, 19, 41],
        [5, 151, 108, -4, 39],
        [-36, 153, 106, -39, 39],
        [-72, 149, 101, -68, 39],
        [-102, 133, 91, -84, 43],
        [-126, 105, 72, -102, 50],
        [-137, 82, 46, -118, 58],
      ];
  const wire = (i, k, offset = 0) => {
    const [y, z, w, sy, sz] = rows[i],
      a = (k * Math.PI) / 2;
    const u = Math.sin(a),
      v = round(Math.cos(a), 0.82);
    return [(w + offset) * u, mix(sy, y, v), mix(sz, z + offset, v)];
  };
  const n = low ? 8 : pro ? 28 : 16,
    count = rows.length;
  for (let i = 0; i < count; i++) {
    if (low && !goalie && i === 4) continue;
    put(
      "steel",
      sweep(
        samples(n + 1, (j) => wire(i, (2 * j) / n - 1)),
        low ? 2.9 : i === 0 || i === count - 1 ? 2.4 : 1.75,
        low ? 3 : pro ? 8 : 5,
      ),
    );
  }
  for (const x of low ? [0.1, 0.53, 1] : [0.092, 0.33, 0.55, 0.78, 1]) {
    both(
      "steel",
      sweep(
        samples(count, (i) => wire(i, x, 1.35)),
        low ? 2.8 : x === 1 ? 2.45 : 1.8,
        low ? 3 : pro ? 8 : 5,
        [1, 0, 0],
      ),
    );
  }
  if (!low) {
    const y = goalie ? 44 : 30,
      z = goalie ? 121 : 124;
    both(
      "rubber",
      pad([25, y - 4, z - 2], [25, y + 13, z - 5], 7, 6, [1, 0, 0], 8, 2),
    );
    both(
      "steel",
      sweep(
        [
          [25, y + 6, z - 3],
          [25, y + 6, z + 5],
        ],
        4.7,
        8,
        [1, 0, 0],
        4.7,
        1,
        true,
      ),
    );
  }
  if (!goalie) {
    put(
      "black",
      shell(
        [
          [-132, 35, 97, 45],
          [-118, 51, 112, 53],
          [-102, 54, 112, 55],
          [-98, 51, 104, 48],
        ],
        low ? 9 : 18,
        0.77,
      ),
    );
    if (!low)
      both(
        "leather",
        sweep(
          [
            [0, -101, 112],
            [27, -102, 110],
            [42, -100, 101],
            [54, -95, 79],
            [63, -89, 58],
          ],
          3.2,
          5,
        ),
      );
  }
}

// A keeper's mask has a rigid jaw and side wings, with the cage spanning
// just the eye opening. White elastic straps meet behind the shell.
function mask(put, both, low, pro = false) {
  const n = low ? 10 : pro ? 32 : 20;
  const side = (y, r, start, span) =>
    samples(n + 1, (i) => {
      const a = (start + ((360 - 2 * start) * i) / n) * rad;
      return [r * Math.sin(a), y, -4 + span * Math.cos(a)];
    });
  put(
    "shell",
    loft(
      [
        side(-81, 88, 51, 104),
        side(-56, 105, 50, 122),
        side(-8, 111, 53, 132),
        side(40, 107, 50, 128),
      ],
      false,
    ),
  );
  both(
    "rubber",
    sweep(
      [
        [77, -78, 59],
        [85, -56, 77],
        [91, -8, 78],
        [86, 36, 78],
      ],
      6,
      low ? 4 : 7,
    ),
  );
  const jaw = (cy, cz, sy, sz, width, shade = 1) =>
    samples(n + 1, (i) => {
      const a = (((2 * i) / n - 1) * Math.PI) / 2;
      const t = Math.cos(a);
      return [
        width * Math.sin(a),
        mix(sy, cy, t),
        mix(sz, cz, t) + 8 * t ** 18,
        shade,
      ];
    });
  const bottom = jaw(-171, 122, -81, -29, 78, 0.74);
  const bottomBand = jaw(-145, 127, -72, -14, 91);
  const middleBand = jaw(-136, 125, -69, -8, 93);
  const topBand = jaw(-132, 124, -68, -6, 94);
  const inside = jaw(-74, 104, -42, 35, 94, 0.63);
  put("shell", loft([bottom, jaw(-174, 130, -76, -29, 84), bottomBand], false));
  put("stripe", loft([bottomBand, middleBand], false));
  put("trim", loft([middleBand, topBand], false));
  put(
    "shell",
    loft(
      [
        topBand,
        jaw(-113, 118, -65, 7, 98),
        jaw(-87, 115, -52, 26, 101),
        jaw(-75, 114, -43, 34, 102),
        inside,
      ],
      false,
    ),
  );
  put("rubber", loft([inside, bottom], false));
  put(
    "shell",
    loft(
      [
        side(-77, 85, 118, 132),
        side(-42, 95, 118, 135),
        side(-8, 100, 118, 138),
      ],
      false,
    ),
  );
  for (const y of [-42, 15]) {
    const lower = y < 0;
    const strap = [
      [111, y, -12],
      [108, y, -45],
      [95, y, -79],
      [74, y, -110],
      [43, y, lower ? -132 : -138],
      [0, y, lower ? -140 : -146],
    ];
    both("white", sweep(strap, 11, low ? 4 : 8, [0, 1, 0], 3, 0.4));
    if (!low) {
      both(
        "steel",
        sweep(
          [
            [105, y, -12],
            [115, y, -12],
          ],
          5,
          8,
          [0, 1, 0],
          5,
          1,
          true,
        ),
      );
      both(
        "leather",
        sweep(
          [
            [106, y - 14, -48],
            [106, y + 14, -48],
          ],
          4,
          6,
          [0, 0, 1],
          7,
          0.62,
          true,
        ),
      );
    }
  }
  put(
    "white",
    sweep(
      [
        [0, -56, -137],
        [0, -39, -143],
        [0, 16, -149],
        [0, 48, -140],
        [0, 79, -123],
        [0, 105, -102],
      ],
      12,
      low ? 4 : 8,
      [1, 0, 0],
      3,
      0.4,
    ),
  );
  if (!low) {
    for (const [x, y, z] of [
      [108, 0, 23],
      [104, -32, 25],
      [87, -76, 46],
    ]) {
      both(
        "rubber",
        sweep(
          [
            [x - 16, y, z],
            [x + 1, y, z],
            [x + 2, y, z, 0.8, 0.32],
          ],
          7,
          10,
          [0, 1, 0],
          8,
          1,
          true,
        ),
      );
    }
    both("steel", pad([24, -72, 119], [24, -95, 116], 6, 5, [1, 0, 0], 8, 2));
  }
}

export function proShell(put, both, low, goalie) {
  lid(put, both, low, goalie, true);
  if (goalie) {
    mask(put, both, low, true);
    cage(put, both, low, true);
  }
}

export function helmet(add, low, goalie) {
  const put = (mat, g) => add("head", mat, g);
  const both = (mat, g) => {
    put(mat, g);
    put(mat, reflect(g.clone()));
  };
  head(add, low);
  lid(put, both, low, goalie);
  if (goalie) mask(put, both, low);
  cage(put, both, low, goalie);
}
