import {
  loft,
  mix,
  pad,
  ring,
  round,
  samples,
  shell,
  sweep,
} from "./gear-geometry.mjs";

// The shaft passes through the origin on the Y axis. The wrist is 75 mm back
// along Z. The loose cuff sits over the end of the jersey when the wrist bends.
function cuff(put, low) {
  const section = (z, r, h, x, shade = 1) =>
    ring(low ? 9 : 24, (a) => {
      const across = round(Math.sin(a), 0.77);
      return [
        x + r * across,
        -h * round(Math.cos(a), 0.77),
        z + Math.max(0, -z - 95) * 0.23 + across * 6 + 3 * Math.sin(2 * a),
        shade,
      ];
    });
  const rim = section(-170, 84, 91, 0);
  const belt = section(-159, 84, 91, 1);
  const welt = section(-154, 82, 90, 2);
  const edge = section(-90, 62, 72, 12);
  put("stripe", loft([rim, belt]));
  put("trim", loft([belt, welt]));
  put("team", loft([welt, section(-122, 76, 83, 6), edge]));
  put(
    "black",
    loft([
      edge,
      section(-85, 60, 69, 11, 0.55),
      section(-88, 44, 51, 8, 0.3),
      section(-151, 42, 47, 0, 0.21),
      section(-166, 60, 68, 0, 0.36),
      section(-170, 76, 82, 0, 0.65),
      rim,
    ]),
  );
  if (!low) {
    put(
      "leather",
      loft([section(-174, 78, 84, 0, 0.55), section(-173, 83, 89, 0), rim]),
    );
    put(
      "black",
      loft([
        section(-103, 68, 75, 11, 0.8),
        section(-98, 67, 76, 11),
        section(-95, 65, 74, 11, 0.77),
      ]),
    );
    // Raised outer cuff roll. Keep the band on the outside of the gauntlet.
    put(
      "team",
      loft([
        section(-151, 82, 89, 1, 0.66),
        section(-147, 85, 91, 2),
        section(-116, 81, 85, 6),
        section(-109, 74, 79, 8, 0.61),
      ]),
    );
  }
}

function finger(put, low, i, detail) {
  const y = (i - 1.5) * 29;
  const s = i === 0 ? 0.88 : 1;
  const forward = i === 0 ? -3 : i === 3 ? -2 : 0;
  const arc = [
    [32, -22],
    [34, 8],
    [28, 31],
    [6, 37],
    [-16, 36],
    [-30, 25],
    [-32, 0],
    [-30, -18],
  ];
  const points = arc.map(([x, z], j) => [
    x,
    y + 2 - j * 0.6,
    z + forward,
    s,
    0.84,
  ]);
  if (low) {
    put(
      "team",
      sweep(
        // Keep the inner chords clear of the shaft at reduced detail.
        [
          [30, -20],
          [34, 15],
          [23, 36],
          [-17, 37],
          [-33, 17],
          [-30, -18],
        ].map(([x, z], j) => [x, y + 2 - j * 0.8, z + forward, s, 0.84]),
        14.4,
        5,
        [0, 1, 0],
        15,
        0.54,
        true,
      ),
    );
    return;
  }
  // Soft leather in the fist and three independent protection blocks above.
  put("black", sweep(points, 15.6, 9, [0, 1, 0], 15, 0.64, true));
  put(
    "leather",
    sweep(
      [
        [-32, y, 9],
        [-33, y - 2, -11],
        [-33, y - 3, -15, 0.78],
      ],
      14,
      8,
      [0, 1, 0],
      16,
      0.63,
      true,
    ),
  );
  const padRows = [
    [
      [42, -6, 0.62],
      [43, 1, 1],
      [40, 19, 1],
      [35, 29, 0.77],
    ],
    [
      [34, 32, 0.7],
      [30, 37, 1],
      [15, 43, 1],
      [2, 45, 1],
      [-5, 44, 0.79],
    ],
    [
      [-8, 44, 0.72],
      [-14, 43, 1],
      [-29, 35, 1],
      [-38, 24, 0.67],
    ],
  ];
  for (const [j, row] of padRows.entries()) {
    const path = row.map(([x, z, k]) => [x, y + 1 - j, z + forward, k * s, k]);
    if (detail) {
      detail.fingerPad(put, path, j);
      continue;
    }
    put("team", sweep(path, 14.2, 10, [0, 1, 0], 15.5, 0.49, true));
  }
}

function rolls(put, low, detail) {
  const base = [
    [0, 0, -115],
    [7, 0, -87],
    [15, 0, -57],
    [20, 0, -38],
    [18, 0, -24],
  ];
  put("black", sweep(base, 58, low ? 7 : 14, [0, 1, 0], 36, 0.58, true));
  if (low) {
    put("team", pad([41, 0, -87], [47, 0, 12], 59, 19, [0, 1, 0], 6));
    return;
  }
  put(
    "black",
    sweep(
      [
        [35, 0, -90],
        [38, 0, -54],
        [36, 0, -26],
        [34, 0, 3],
        [31, 0, 23],
      ],
      58,
      14,
      [0, 1, 0],
      16,
      0.47,
      true,
    ),
  );
  put(
    "leather",
    sweep(
      [
        [-21, -25, -79],
        [-25, -18, -56],
        [-28, -16, -30],
        [-28, -16, -19],
      ],
      39,
      12,
      [0, 1, 0],
      13,
      0.66,
      true,
    ),
  );
  // Four bowed rolls, with recessed channels between the pads.
  for (let i = 0; i < 4; i++) {
    const z = -76 + i * 25;
    const h = 64 - i * 2;
    const x = 49 + Math.sin((i * Math.PI) / 3) * 5;
    const row = [
      [x - 14, -h, z - 3, 0.68, 0.67],
      [x - 7, -h + 5, z - 3, 1],
      [x, -28, z + 2, 1],
      [x + 1, 0, z + 6, 1],
      [x, 28, z + 2, 1],
      [x - 5, h - 7, z - 3, 1],
      [x - 14, h, z - 3, 0.7, 0.67],
    ];
    const surface = row.map(([cx, y, cz, k, value]) =>
      ring(16, (t) => [
        cx + 15 * k * round(Math.sin(t), 0.57),
        y,
        cz + 12 * k * round(Math.cos(t), 0.57),
        value,
      ]),
    );
    if (i === 2) {
      put(
        "stripe",
        loft(
          surface.map((points) => points.slice(3, 6)),
          false,
        ),
      );
      put(
        "team",
        loft(
          surface.map((points) => points.slice(5).concat(points.slice(0, 4))),
          false,
          true,
        ),
      );
    } else put("team", loft(surface, true, true));
    detail?.roll(put, surface, i);
  }
  put(
    "leather",
    sweep(
      [
        [-22, -43, -76],
        [-24, -50, -52],
        [-20, -47, -34],
        [-20, -33, -28],
      ],
      15,
      9,
      [1, 0, 0],
      12,
      0.7,
      true,
    ),
  );
}

function thumb(put, low) {
  const curve = [
    [-21, 21, -85, 0.87],
    [-32, 40, -58],
    [-38, 43, -24],
    [-43, 30, 4],
    [-42, 12, 18, 0.85],
    [-39, 6, 22, 0.6],
  ];
  put("team", sweep(curve, 22, low ? 6 : 14, [1, 0, 0], 24, 0.63, true));
  if (!low) {
    put(
      "black",
      sweep(
        [
          [-34, 8, -73],
          [-39, 20, -49],
          [-40, 20, -22],
          [-44, 9, -5],
        ],
        12,
        10,
        [1, 0, 0],
        15,
        0.75,
        true,
      ),
    );
    put(
      "team",
      sweep(
        [
          [-43, 49, -73, 0.76],
          [-54, 51, -57],
          [-59, 52, -37],
          [-61, 52, -16, 0.76],
        ],
        13,
        10,
        [1, 0, 0],
        16,
        0.59,
        true,
      ),
    );
    put(
      "stripe",
      sweep(
        [
          [-54, 49, -73, 0.6],
          [-69, 50, -55],
          [-73, 51, -39],
          [-72, 51, -25, 0.7],
        ],
        3.8,
        6,
        [0, 1, 0],
        2.5,
        0.64,
        true,
      ),
    );
    put(
      "black",
      sweep(
        [
          [-55, 51, -14],
          [-61, 40, 4],
          [-61, 21, 18],
          [-52, 7, 25, 0.6],
        ],
        8,
        9,
        [1, 0, 0],
        16,
        0.63,
        true,
      ),
    );
  }
}

// The stick hand carries a pad across the back of the fist. Canting the
// plate here keeps the wrist straight when the blocker faces the shot.
function blocker(put, low) {
  const offer = (mat, g) => put(mat, g.rotateZ(0.93).rotateY(Math.PI / 4));
  const n = low ? 8 : 20;
  const edge = (y, w, z, depth, slant = 0) =>
    ring(n, (a) => {
      const x = round(Math.sin(a), 0.26),
        t = round(Math.cos(a), 0.26);
      return [x * w, y + slant * x, z + depth * t, 0.88 + 0.12 * t];
    });
  const first = edge(-89, 102, 87, 23, -35);
  const second = edge(-48, 102, 87, 23, -35);
  const third = edge(-35, 102, 87, 23, -35);
  const last = edge(-22, 102, 87, 23, -35);
  offer(
    "white",
    loft([edge(-151, 90, 85, 14), edge(-144, 100, 86, 22), first], true, true),
  );
  offer("team", loft([first, second]));
  offer("white", loft([second, third]));
  offer("trim", loft([third, last]));
  offer(
    "white",
    loft(
      [
        last,
        edge(108, 102, 87, 23),
        edge(145, 102, 93, 23),
        edge(192, 101, 117, 23),
        edge(202, 96, 121, 16),
      ],
      true,
      "end",
    ),
  );
  offer(
    "white",
    shell(
      [
        [-82, 50, 77, 46],
        [-66, 72, 75, 24],
        [78, 60, 77, 24],
        [103, 42, 78, 37],
      ],
      low ? 6 : 14,
      0.6,
    ),
  );
  if (!low) {
    for (const s of [-1, 1]) {
      offer(
        "white",
        sweep(
          [
            [s * 95, -145, 102],
            [s * 99, -134, 107],
            [s * 99, 110, 107],
            [s * 99, 145, 113],
            [s * 98, 193, 137],
          ],
          4.7,
          6,
        ),
      );
      for (const y of [-116, -88, 31, 59, 87, 115]) {
        offer(
          "leather",
          sweep(
            [
              [s * 102, y, 94],
              [s * 104, y + 6, 99],
              [s * 102, y + 12, 103],
            ],
            1.4,
            4,
          ),
        );
      }
    }
    offer("black", pad([76, -84, 58], [76, 89, 57], 14, 12, [1, 0, 0]));
    offer("white", pad([83, -73, 54], [85, 93, 47], 13, 15, [1, 0, 0]));
  }
}

// The trapper has a deep woven pocket between its thumb and finger guards.
// Its palm is open to +Z, the same direction as the goalie's chest.
function catcher(put, low) {
  const n = low ? 8 : 22;
  const arc = (y, left, right, front, back, dish = 0) =>
    ring(n, (a) => {
      const t = round(Math.sin(a), 0.62);
      const z = round(Math.cos(a), 0.57);
      return [
        mix(left, right, (t + 1) / 2),
        y,
        mix(back, front, (z + 1) / 2) - dish * (1 - t * t),
        0.88 + 0.12 * z,
      ];
    });
  const begin = arc(-159, -91, 52, 19, -37),
    seam = arc(-95, -115, 79, 31, -61);
  const join = arc(-63, -125, 96, 36, -65, 7),
    last = arc(-50, -128, 108, 40, -68, 11);
  put("white", loft([begin, arc(-148, -103, 70, 28, -53), seam], true, true));
  put("team", loft([seam, join]));
  put("trim", loft([join, last]));
  put(
    "white",
    loft(
      [
        last,
        arc(-13, -137, 142, 49, -56, 32),
        arc(27, -139, 161, 61, -43, 50),
        arc(47, -132, 160, 68, -35, 41),
      ],
      true,
      "end",
    ),
  );
  put(
    "white",
    loft(
      [
        arc(20, -141, 6, 57, -56),
        arc(65, -139, -38, 70, -55),
        arc(112, -122, -65, 78, -38),
        arc(151, -92, -55, 73, -12),
        arc(183, -58, -24, 65, 12),
        arc(195, -37, 16, 54, 24),
      ],
      true,
      true,
    ),
  );
  put(
    "white",
    loft(
      [
        arc(20, 10, 160, 55, -55),
        arc(61, 53, 163, 70, -59),
        arc(110, 78, 150, 73, -39),
        arc(159, 62, 115, 64, -12),
        arc(187, 26, 79, 57, 15),
        arc(194, -6, 44, 49, 25),
      ],
      true,
      true,
    ),
  );
  put(
    "leather",
    sweep(
      [
        [0, -14, -145, 0.88, 0.68],
        [0, -12, -114],
        [0, -4, -52, 0.94],
      ],
      75,
      low ? 7 : 14,
      [1, 0, 0],
      82,
      0.78,
      true,
    ),
  );
  const pocket = (angle, r = 1) => [
    7 + 78 * Math.cos(angle) * r - 10 * Math.sin(angle) * r,
    115 + 75 * Math.sin(angle) * r + 5 * Math.cos(angle) * r,
    51 - 106 * (1 - r * r),
  ];
  put(
    "white",
    sweep(
      samples(n + 1, (i) => pocket((2 * Math.PI * i) / n)),
      12,
      low ? 5 : 9,
    ),
  );
  const lines = low ? 3 : 7;
  for (const sign of [-1, 1]) {
    for (let i = 1; i <= lines; i++) {
      const u = (2 * i) / (lines + 1) - 1;
      const thread = samples(low ? 3 : 7, (k) => {
        const v = ((2 * k) / (low ? 2 : 6) - 1) * Math.sqrt(1 - u * u);
        return pocket(
          Math.atan2(v, u) + (sign * Math.PI) / 4,
          Math.hypot(u, v),
        );
      });
      put("white", sweep(thread, low ? 4 : 2.6, low ? 3 : 5));
    }
  }
  if (!low) {
    // Bound finger edge and tied lacing at the perimeter of the pocket.
    put(
      "white",
      sweep(
        [
          [-109, -58, 5, 0.35],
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
          [93, -67, 1, 0.36],
        ],
        8,
        8,
      ),
    );
    put(
      "white",
      sweep(
        [
          [-93, -121, 10, 0.45],
          [-92, -98, 26, 0.9],
          [-86, -75, 29],
          [-55, -37, 27],
          [-14, 8, 16],
          [10, 46, 36],
        ],
        7,
        8,
      ),
    );
    put(
      "white",
      sweep(
        [
          [5, 0, -90],
          [67, 17, -83],
          [98, 55, -57],
          [106, 105, -29],
        ],
        36,
        14,
        [0, 1, 0],
        15,
        0.52,
        true,
      ),
    );
    put(
      "white",
      sweep(
        [
          [-85, -50, -71],
          [-37, -69, -109],
          [18, -65, -101],
          [71, -45, -70],
        ],
        18,
        10,
        [0, 1, 0],
        13,
        0.58,
        true,
      ),
    );
    put(
      "white",
      sweep(
        [
          [97, -31, 23],
          [102, -8, 44],
          [93, 22, 52],
          [73, 47, 59],
          [61, 64, 60],
        ],
        4.5,
        7,
      ),
    );
    put(
      "leather",
      sweep(
        [
          [-92, -9, 38],
          [-113, 38, 61],
          [-114, 65, 70],
          [-106, 93, 75],
          [-93, 114, 75],
        ],
        1.8,
        5,
      ),
    );
    for (let i = 0; i < 18; i++) {
      const a = (2 * Math.PI * i) / 18;
      const pt = (u, v, h) => {
        const [x, y, z] = pocket(a + u);
        return [x + v * Math.cos(a), y + v * Math.sin(a), z + h];
      };
      put(
        "leather",
        sweep(
          [pt(0, -13, -6), pt(0.02, -8, 10), pt(0.04, 3, 13), pt(0.07, 12, 0)],
          1.4,
          5,
        ),
      );
    }
  }
}

export function glove(put, low, goalieSide, detail) {
  if (goalieSide === "L") return catcher(put, low);
  if (goalieSide === "R") blocker(put, low);
  if (detail) detail.cuff(put);
  else cuff(put, low);
  rolls(put, low, detail);
  for (let i = 0; i < 4; i++) finger(put, low, i, detail);
  thumb(put, low);
}
