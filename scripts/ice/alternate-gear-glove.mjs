import { cushion, stitching, tau } from "./alternate-gear-shapes.mjs";
import {
  loft,
  mix,
  pad,
  ring,
  round,
  samples,
  sweep,
} from "./gear-geometry.mjs";

// Hollow flared gauntlets turn with the grip while the sleeve follows
// the forearm. The palms terminate behind the shaft in either wrist pose.
function cuff(put, low, toon) {
  const n = low ? 8 : 20;
  const section = (z, w, h, shade = 1) =>
    ring(n, (a) => [
      w * round(Math.sin(a), 0.84),
      -h * round(Math.cos(a), 0.84),
      z + 6 * Math.sin(a),
      shade,
    ]);
  const deep = toon ? -161 : -177;
  const back = section(deep, 86, 93, 0.85);
  const hem = section(deep + 10, 91, 96);
  const join = section(deep + 27, 90, 94);
  const end = section(-79, 66, 71, 0.81);
  put(toon ? "stripe" : "hide", loft([back, hem]));
  put(toon ? "trim" : "suede", loft([hem, join]));
  put(toon ? "team" : "saddle", loft([join, section(-109, 81, 89), end]));
  put(
    toon ? "black" : "hide",
    loft([
      end,
      section(-83, 46, 53, 0.37),
      section(deep + 8, 55, 61, 0.28),
      section(deep - 5, 75, 81, 0.48),
      back,
    ]),
  );
  if (low) return;
  const roll = section(-89, 75, 80);
  put(toon ? "stripe" : "hide", loft([section(-103, 81, 89), roll, end]));
  if (toon) {
    put(
      "team",
      loft([
        join,
        section(-126, 90, 96),
        section(-110, 86, 91),
        section(-103, 78, 86, 0.79),
      ]),
    );
  } else {
    const seam = samples(35, (i) => {
      const a = (tau * i) / 34;
      return [
        90 * round(Math.sin(a), 0.84),
        -94.5 * round(Math.cos(a), 0.84),
        deep + 22 + 6 * Math.sin(a),
      ];
    });
    stitching(put, seam, 13, 1.38);
    for (const s of [-1, 1]) {
      put(
        "hide",
        sweep(
          [
            [-86, 33 * s, -164],
            [-86, 25 * s, -140],
            [-78, 24 * s, -103],
          ],
          8.5,
          8,
          [0, 1, 0],
          4,
          0.61,
          true,
        ),
      );
    }
    put(
      "cream",
      sweep(
        samples(8, (i) => [-92 + i * 1.36, i % 2 ? -27 : 27, -158 + i * 8]),
        2.9,
        7,
      ),
    );
  }
}

function fist(put, low, toon) {
  const material = toon ? "team" : "saddle",
    inside = toon ? "black" : "hide";
  put(
    inside,
    sweep(
      [
        [0, 0, -99, 0.81, 0.58],
        [3, 0, -75],
        [5, 1, -46],
        [5, 0, toon ? -26 : -24, 0.73, 0.66],
      ],
      toon ? 67 : 54,
      low ? 8 : 16,
      [1, 0, 0],
      toon ? 71 : 59,
      0.7,
      true,
    ),
  );
  // Each finger follows the shaft through just over half a turn. The tip
  // curls under the palm on the far side of the shaft.
  for (let i = 0; i < 4; i++) {
    const step = toon ? 35 : 29;
    const y = (i - 1.5) * step;
    const scale = i === 0 ? 0.91 : 1;
    const outer = toon
      ? [
          [31, -85, 0.59],
          [53, -62],
          [57, -21],
          [54, 12],
          [40, 36],
          [18, 50],
          [-8, 51],
          [-33, 43],
          [-44, 19],
          [-41, -10, 0.67],
        ]
      : [
          [32, -88, 0.47],
          [44, -53],
          [44, -19],
          [41, 11],
          [33, 31],
          [15, 40],
          [-7, 41],
          [-25, 34],
          [-34, 16],
          [-33, -15, 0.61],
        ];
    const points = outer
      .map(([x, z, r = 1], j) => [
        x,
        y + 2 - j * 0.46,
        z,
        (low ? 0.955 : 1) * scale * r,
        j > 7 ? 0.7 : j < 2 ? 0.65 : 1,
      ])
      .filter((_, j) => !low || j !== 1);
    const finger = sweep(
      points,
      step * 0.535,
      low ? 5 : 12,
      [0, 1, 0],
      toon ? 24 : 17,
      toon ? 0.79 : 0.59,
      true,
    );
    put(material, finger);
    if (!low) {
      if (toon) {
        // Fit the accent to the exact curvature of each knuckle.
        const pos = finger.attributes.position;
        const rows = [3, 4, 5].map((j) =>
          samples(12, (k) => {
            const index = j * 12 + k;
            return [pos.getX(index), pos.getY(index), pos.getZ(index)].map(
              (v, axis) => mix(points[j][axis], 1000 * v, 1.09),
            );
          }),
        );
        put("trim", loft(rows));
      } else {
        const seam = outer
          .slice(1, -1)
          .map(([x, z], j) => [x + (j === 0 ? 5 : 0), y + 13.9 * scale, z]);
        put("hide", sweep(seam, 1.9, 6));
        stitching(
          put,
          [
            [57, y + 6, -54],
            [60, y + 6, -20],
            [57, y + 6, 10],
            [45, y + 6, 40],
            [22, y + 6, 55],
            [-6, y + 6, 56],
            [-31, y + 6, 43],
          ],
          10,
          1.04,
          "suede",
        );
      }
    }
  }
  // Ball of the thumb sits opposite the knuckles, clear of the wood.
  const thumb = toon
    ? [
        [-37, 32, -77, 0.69],
        [-48, 54, -52],
        [-53, 52, -8],
        [-56, 37, 22],
        [-55, 14, 38, 0.87],
        [-48, 3, 37, 0.34],
      ]
    : [
        [-32, 23, -80, 0.54],
        [-37, 42, -51],
        [-43, 46, -16],
        [-47, 33, 10],
        [-48, 14, 21, 0.91],
        [-39, 4, 25, 0.49],
      ];
  put(
    material,
    sweep(
      thumb,
      toon ? 31 : 23,
      low ? 6 : 14,
      [1, 0, 0],
      toon ? 28 : 22,
      0.78,
      true,
    ),
  );
  if (low) return;
  if (toon) {
    put(
      "stripe",
      sweep(
        [
          [-72, 52, -66, 0.42],
          [-80, 54, -44],
          [-83, 51, -18],
          [-85, 43, 6, 0.45],
        ],
        6.7,
        8,
        [0, 1, 0],
        5.7,
        0.77,
        true,
      ),
    );
    put("team", cushion([64, 0, -41], [26, 75, 43], 16, 0.71));
    put(
      "stripe",
      sweep(
        [
          [72, -61, -56, 0.43],
          [87, -37, -51],
          [90, 1, -46],
          [87, 39, -40],
          [73, 67, -32, 0.34],
        ],
        7.9,
        9,
        [0, 0, 1],
        4,
        0.74,
        true,
      ),
    );
  } else {
    put(
      "suede",
      sweep(
        [
          [-49, 36, -66],
          [-60, 43, -38],
          [-66, 41, -15],
          [-66, 26, 4],
          [-59, 15, 17],
        ],
        6.1,
        8,
        [0, 1, 0],
        3.9,
        0.78,
        true,
      ),
    );
    for (let i = 0; i < 4; i++) {
      const z = -78 + i * 21;
      put(
        "saddle",
        sweep(
          [
            [33, -60, z, 0.48, 0.65],
            [51, -48, z],
            [62, -25, z],
            [64, 0, z],
            [62, 25, z],
            [51, 48, z],
            [35, 60, z, 0.5, 0.71],
          ],
          11.4,
          10,
          [0, 0, 1],
          15,
          0.74,
          true,
        ),
      );
    }
    stitching(
      put,
      [
        [54, -54, -75],
        [66, -39, -73],
        [77, -14, -71],
        [78, 11, -71],
        [71, 34, -70],
        [56, 52, -68],
      ],
      9,
      1.27,
    );
  }
}

// The blocker tilts 45 degrees towards play before the stick wrist turns.
function blocker(put, low, toon) {
  const offer = (mat, g) => put(mat, g.rotateZ(0.93).rotateY(Math.PI / 4));
  const n = low ? 8 : 22;
  const section = (y, w, z, d, shade = 1) =>
    ring(n, (a) => [
      w * round(Math.sin(a), toon ? 0.58 : 0.4),
      y,
      z + d * round(Math.cos(a), 0.51),
      shade,
    ]);
  const toe = section(-167, 92, 98, 22);
  const bottom = section(-119, 105, 98, 29);
  const end = section(166, 96, 115, 22);
  offer(
    toon ? "stripe" : "hide",
    loft([section(-173, 79, 98, 12, 0.66), toe, bottom], true, true),
  );
  offer(
    toon ? "team" : "saddle",
    loft(
      [
        bottom,
        section(84, 105, 98, 29),
        section(140, 106, 108, 28),
        end,
        section(174, 82, 117, 13, 0.72),
      ],
      true,
      "end",
    ),
  );
  if (toon) {
    const band = (y, z, w) =>
      samples(low ? 5 : 13, (i) => {
        const x = i / (low ? 2 : 6) - 1;
        return [x * w, y + 52 * x, z - 8 * x ** 6];
      });
    for (const [mat, y, r] of [
      ["trim", -42, 28],
      ["stripe", 3, 12],
    ]) {
      offer(mat, loft([band(y - r, 129, 89), band(y + r, 129, 89)], false));
    }
  } else if (!low) {
    for (let i = 0; i < 4; i++)
      for (let j = 0; j < 6; j++) {
        const x = (i - 1.5) * 42,
          y = (j - 2.5) * 41;
        const z = 129 + Math.max(0, y - 84) * 0.155;
        offer(
          "hide",
          sweep(
            [
              [x, y, z - 10],
              [x, y, z],
            ],
            13,
            10,
            [0, 1, 0],
            12,
            0.65,
            true,
          ),
        );
      }
  }
  offer(
    toon ? "black" : "hide",
    pad([52, -83, 60], [51, 104, 61], 36, 22, [1, 0, 0], low ? 6 : 12),
  );
  if (!low) {
    const edge = [
      [-88, -129, 118],
      [-88, 84, 120],
      [-86, 132, 128],
      [-72, 152, 134],
      [0, 156, 138],
      [72, 152, 134],
      [86, 132, 128],
      [88, 84, 120],
      [88, -129, 118],
      [79, -148, 119],
      [0, -151, 123],
      [-79, -148, 119],
      [-88, -129, 118],
    ];
    offer(toon ? "stripe" : "hide", sweep(edge, toon ? 6 : 4.6, 8));
    if (!toon)
      stitching(
        offer,
        edge.map(([x, y, z]) => [x, y, z + 4]),
        15,
        1.45,
      );
  }
}

function trapper(put, low, toon) {
  const main = toon ? "team" : "saddle",
    palm = toon ? "stripe" : "suede",
    seam = toon ? "trim" : "hide";
  const n = low ? 8 : 18;
  // Open heel above the sleeve, surrounded by two rolls cupping the web.
  put(main, cushion([0, -19, -63], [71, 70, 54], low ? 6 : 14));
  put(
    main,
    sweep(
      [
        [0, -86, -35, 0.71],
        [0, -70, -19],
        [0, -5, -12],
        [0, 26, -7, 0.85],
      ],
      136,
      n,
      [1, 0, 0],
      68,
      0.66,
      true,
    ),
  );
  put(
    seam,
    sweep(
      [
        [0, -143, -11, 0.77],
        [0, -132, -10],
        [0, -86, -14],
      ],
      115,
      n,
      [1, 0, 0],
      53,
      0.55,
      true,
    ),
  );
  put(
    main,
    sweep(
      [
        [-66, -52, -15, 0.83],
        [-98, 6, 1],
        [-117, 77, 16],
        [-97, 139, 31],
        [-57, 178, 43, 0.87],
        [-7, 185, 36, 0.53],
      ],
      toon ? 52 : 45,
      n,
      [1, 0, 0],
      56,
      0.86,
      true,
    ),
  );
  put(
    main,
    sweep(
      [
        [61, -48, -18],
        [107, 9, -2],
        [123, 79, 16],
        [106, 134, 25],
        [64, 176, 39, 0.87],
        [9, 185, 43, 0.54],
      ],
      toon ? 57 : 51,
      n,
      [1, 0, 0],
      59,
      0.83,
      true,
    ),
  );
  const center = (u, v) => [
    4 + 81 * u,
    103 + 78 * v,
    76 - 118 * (1 - u * u - v * v),
  ];
  const circle = samples(n + 1, (i) => {
    const a = (i * tau) / n;
    const [x, y, z] = center(Math.cos(a), Math.sin(a));
    return ring(low ? 5 : 12, (b) => [
      x + 14 * Math.cos(a) * Math.cos(b),
      y + 14 * Math.sin(a) * Math.cos(b),
      z - 14 * Math.sin(b),
    ]);
  });
  put(palm, loft(circle));
  const lines = low ? 3 : 7;
  for (let i = 0; i < lines; i++) {
    const u = (2 * (i + 1)) / (lines + 1) - 1;
    for (const side of [-1, 1]) {
      const net = samples(low ? 3 : 7, (j) => {
        const v = (j / (low ? 1 : 3) - 1) * Math.sqrt(1 - u * u);
        return center((u + v) * Math.SQRT1_2, side * (v - u) * Math.SQRT1_2);
      });
      put(toon ? "stripe" : "cream", sweep(net, toon ? 5 : 3.4, low ? 3 : 6));
    }
  }
  if (low) return;
  const roll = [
    [-104, -78, 14],
    [-130, -27, 27],
    [-150, 25, 41],
    [-149, 93, 59],
    [-117, 154, 68],
    [-53, 202, 74],
    [0, 201, 69],
    [63, 196, 77],
    [117, 155, 74],
    [153, 99, 57],
    [159, 22, 44],
    [137, -38, 24],
    [99, -87, 8],
  ];
  put(
    seam,
    sweep(
      roll.map(([x, y, z]) => [x, y, z + (toon ? 13 : 8)]),
      toon ? 12 : 10,
      10,
    ),
  );
  put(
    palm,
    sweep(
      [
        [-101, -65, 34],
        [-58, -35, 51],
        [-37, -7, 47],
        [0, 22, 54],
        [46, 2, 47],
        [87, -40, 44],
        [111, -72, 21],
      ],
      9,
      8,
    ),
  );
  if (!toon) {
    stitching(
      put,
      roll.map(([x, y, z]) => [x, y, z + 18]),
      13,
      1.83,
    );
    for (let i = 0; i < n; i++) {
      const a = (tau * i) / n;
      const tie = [0.81, 0.94, 1.12, 1.26].map((r) => [
        4 + 81 * r * Math.cos(a),
        103 + 78 * r * Math.sin(a),
        90 - 245 * (r - 1) ** 2,
      ]);
      put("hide", sweep(tie, 2.9, 6));
    }
  }
  put(
    palm,
    sweep(
      [
        [-95, -99, 34],
        [0, -113, 45],
        [94, -99, 34],
      ],
      toon ? 14 : 8,
      9,
      [0, 1, 0],
      4,
      0.68,
    ),
  );
  put(
    seam,
    sweep(
      [
        [64, -9, -65],
        [97, 43, -52],
        [111, 99, -36],
        [83, 145, -16],
      ],
      31,
      9,
      [1, 0, 0],
      18,
      0.63,
      true,
    ),
  );
}

export function alternateGlove(put, low, side, toon) {
  cuff(put, low, toon);
  if (side === "L") trapper(put, low, toon);
  else {
    fist(put, low, toon);
    if (side === "R") blocker(put, low, toon);
  }
}
