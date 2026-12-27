import { stitching, tau } from "./alternate-gear-shapes.mjs";
import { loft, mix, pad, ring, samples, sweep } from "./gear-geometry.mjs";
import { crown, lowerEdge, proShell } from "./gear-helmet.mjs";

// Counterbored fasteners sit on the side of the shell or in a visor pivot.
function fastener(both, x, y, z, r = 5) {
  const bolt = (mat, u, v, size) =>
    both(
      mat,
      sweep(
        [
          [u, y, z],
          [v - 0.5, y, z],
          [v, y, z, 0.86],
        ],
        size,
        14,
        [0, 1, 0],
        size,
        1,
        true,
      ),
    );
  bolt("rubber", x - r, x, r + 1);
  bolt("steel", x - 0.5, x + 1.3, r);
  for (const a of [0.29, Math.PI * 0.5 + 0.29]) {
    const point = (k) => [
      x + 1.24,
      y + k * r * Math.sin(a),
      z + k * r * Math.cos(a),
    ];
    both("vinyl", sweep([point(-0.58), point(0.58)], 0.56, 5));
  }
}

function halfVisor(put, both, low) {
  // The lower edge curves up towards each pivot. A slight convex bulge
  // catches a continuous highlight when the wearer turns their head.
  const surface = (u, v, d = 0) => {
    const a = u * 1.36,
      b = Math.sin(v * Math.PI),
      t = Math.abs(u);
    const x = (107 + 2.3 * b + d) * Math.sin(a);
    const y = mix(
      -58 + 38 * t ** 2.7 + 12 * t ** 12,
      30 - 4 * t * t - 3 * t ** 8,
      v,
    );
    const z = 10 + (121 - 7 * v + 4 * b + d) * Math.cos(a);
    return [x, y, z];
  };
  const n = low ? 16 : 54;
  const row = (t, d = 0) =>
    samples(n + 1, (i) => surface((2 * i) / n - 1, t, d));
  put(
    "visor",
    loft(
      samples(low ? 4 : 11, (i) => row(i / (low ? 3 : 10))),
      false,
    ),
  );
  put("steel", sweep(row(0), low ? 1.3 : 0.74, low ? 4 : 8));
  const seal = samples(low ? 8 : 26, (i) =>
    surface((0.58 * i) / (low ? 7 : 25), 1, -4.3),
  );
  both("vinyl", sweep(seal, 2.7, low ? 4 : 9, [0, 1, 0], 4.2, 0.61));
  if (!low) {
    put("steel", sweep(row(1), 0.78, 7));
    put("visor", loft([row(0, -2.4), row(0)], false));
    both("rubber", pad([100, 6, 59], [102, 6, 28], 16, 5, [0, 1, 0], 12, 3));
    both("vinyl", pad([103, 7, 58], [106, 7, 29], 15, 3.2, [0, 1, 0], 16, 3));
    both("visor", pad([106, 7, 57], [109, 7, 30], 13.7, 3.6, [0, 1, 0], 16, 3));
    both(
      "steel",
      sweep(
        [
          [110, -4, 35],
          [111, -5, 49],
          [109, -3, 55],
          [109, 15, 55],
          [111, 18, 51],
          [112, 18, 35],
        ],
        1.2,
        7,
      ),
    );
    fastener(both, 112, 7, 38, 5.2);
    fastener(both, 110, 7, 50, 4.1);
  } else both("vinyl", pad([104, 7, 60], [106, 7, 27], 15, 5, [0, 1, 0], 6, 4));
}

function straps(put, both, low) {
  // Ear guards leave the ear uncovered at the centre. The yoke carries
  // tension from the rear anchor and the temple to the chin buckle.
  const front = [
    [94, 13, 31],
    [97, -4, 20],
    [96, -21, 15],
    [92, -41, 8],
    [87, -51, -1],
    [85, -53, -17],
    [89, -42, -30],
    [92, -23, -36],
    [97, 5, -37],
  ];
  both("visor", sweep(front, 5.1, low ? 4 : 10, [1, 0, 0], 10, 0.73, true));
  const jaw = [
    [95, 2, 31],
    [90, -29, 32],
    [81, -58, 33],
    [70, -82, 36],
    [57, -102, 41],
    [42, -113, 47],
    [21, -119, 52],
    [0, -121, 54],
  ];
  const band = jaw.concat(
    jaw
      .slice(0, -1)
      .toReversed()
      .map(([x, y, z]) => [-x, y, z]),
  );
  put("weave", sweep(band, 8.8, low ? 5 : 10, [0, 0, 1], 2.1, 0.53));
  const yoke = [
    [90, -25, -73],
    [98, -33, -41],
    [97, -44, -15],
    [93, -51, 9],
    [85, -54, 31],
  ];
  both("vinyl", sweep(yoke, 9, low ? 5 : 10, [0, 1, 0], 2.9, 0.57, true));
  if (low) return;
  for (const sign of [-1, 1]) {
    both(
      "weave",
      sweep(
        jaw.map(([x, y, z]) => [x + (y > -108 ? 1 : 0), y - 1, z + sign * 7.9]),
        1.3,
        6,
      ),
    );
    both(
      "vinyl",
      sweep(
        front.map(([x, y, z]) => [x + 3.3, y, z + sign * 4.8]),
        1.68,
        6,
      ),
    );
  }
  stitching(
    both,
    [
      [94, -2, 27],
      [91, -27, 28],
      [83, -56, 29],
      [73, -83, 33],
      [60, -102, 38],
      [44, -114, 44],
      [22, -120, 49],
      [0, -122, 51],
    ],
    5.2,
    0.52,
    "leather",
  );
  both("rubber", pad([96, -44, 13], [86, -58, 38], 13, 3.1, [0, 1, 0], 10));
  fastener(both, 97, -48, 15, 4.1);
  fastener(both, 92, -55, 33, 5);
  fastener(both, 98, -30, -53, 5.3);
  const latch = [
    [69, -91, 31],
    [76, -80, 27],
    [79, -75, 29],
    [78, -74, 46],
    [76, -78, 49],
    [68, -92, 53],
    [66, -94, 51],
    [67, -95, 34],
    [69, -91, 31],
  ];
  both("vinyl", sweep(latch, 2.6, 8));
  both(
    "steel",
    sweep(
      [
        [73, -85, 29],
        [73, -85, 51],
      ],
      1.6,
      8,
    ),
  );
  both(
    "weave",
    sweep(
      [
        [73, -81, 39],
        [70, -90, 42],
        [67, -96, 43],
        [65, -99, 43, 0.73],
      ],
      8.7,
      9,
      [0, 0, 1],
      2.4,
      0.52,
      true,
    ),
  );
}

function trim(put, both, low, goalie) {
  const shape = goalie ? [1, 1, 1] : [0.946, 0.943, 0.954];
  const at = (a, b, r) => crown(a, b, r).map((x, i) => x * shape[i]);
  // The compressible liner fills the shell-to-forehead gap. On the rear
  // edge the liner rises at the nape for a cleaner head turn.
  const padding = (d, offset) =>
    ring(low ? 16 : 64, (a) => {
      const yaw = (a * 360) / tau - (a > Math.PI ? 360 : 0);
      return at(yaw, lowerEdge(yaw) + d, offset);
    });
  put(
    "weave",
    loft([
      padding(5, -30),
      padding(-1, -28),
      padding(-3.1, -19),
      padding(-2.1, -8),
    ]),
  );
  if (low) return;
  const brow = samples(37, (i) => {
    const a = (i / 18 - 1) * 66;
    return at(a, lowerEdge(a) + 0.9, 1.6);
  });
  put("shell", sweep(brow, 2.1, 8, [0, 1, 0], 2.8, 0.67));
  const groove = (a, b) => at(a, b, 1.1);
  for (const path of [
    [
      [6, 10],
      [7, 18],
      [9, 27],
      [12, 43],
      [15, 56],
      [21, 68],
      [37, 79],
      [90, 84],
      [146, 82],
      [160, 73],
      [170, 56],
      [171, 45],
    ],
    [
      [91, 13],
      [99, 14],
      [111, 14],
      [119, 12],
      [127, 10],
      [134, 7],
    ],
    ...(goalie
      ? []
      : [
          [
            [112, -16],
            [116, -11],
            [124, -4],
            [137, 7],
            [158, 12],
            [180, 13],
          ],
        ]),
    [
      [138, 26],
      [146, 24],
      [154, 23],
      [164, 21],
      [180, 21],
    ],
  ]) {
    both(
      "vinyl",
      sweep(
        path.map(([a, b]) => groove(a, b)),
        0.72,
        6,
      ),
    );
    both(
      "shell",
      sweep(
        path.map(([a, b]) => at(a, b + 1.7, 1.5)),
        1.55,
        7,
      ),
    );
  }
  // Recessed ventilation slots have narrow internal ribs, moulded lips
  // and an adjustment rail underneath the lower side opening.
  for (const [a, b, w, h, k] of [
    [46, 29, 15, 2.7, -0.8],
    [88, 27, 19, 2.4, -2],
    [129, 16, 11, 4, -1],
    [155, 36, 8, 4, 0],
  ]) {
    for (const ratio of [-0.56, 0.54]) {
      const center = b + k * ratio;
      const path = samples(5, (i) =>
        at(a + w * ratio, center + h * (i / 2 - 1), 3.25),
      );
      both("leather", sweep(path, 0.78, 6, [1, 0, 0]));
    }
  }
  const rail = samples(15, (i) => at(74 + 2.74 * i, 16 - 0.19 * i, 1.6));
  both("shell", sweep(rail, 6.3, 9, [0, 1, 0], 2, 0.57));
  both(
    "vinyl",
    sweep(
      rail.map(([x, y, z]) => [x + 2.2, y, z]),
      1.8,
      7,
      [0, 1, 0],
      1.1,
    ),
  );
  for (const a of [80, 87, 94, 101, 108]) {
    const [x, y, z] = at(a, 13.5, 5);
    both(
      "shell",
      sweep(
        [
          [x, y - 1.4, z],
          [x, y + 4.2, z],
        ],
        1.2,
        7,
        [1, 0, 0],
        2.1,
        0.65,
        true,
      ),
    );
  }
  if (!goalie) {
    const adjust = samples(17, (i) => at(144 + 2.25 * i, -16, 2));
    both("vinyl", sweep(adjust, 8.4, 11, [0, 1, 0], 3.7, 0.63));
    for (let i = 0; i < 6; i++) {
      const x = 3 + i * 5;
      const y = -1.2;
      put(
        "rubber",
        sweep(
          [
            [x, y - 5, -134],
            [x, y + 4, -135],
          ],
          1.05,
          6,
        ),
      );
      put(
        "rubber",
        sweep(
          [
            [-x, y - 5, -134],
            [-x, y + 4, -135],
          ],
          1.05,
          6,
        ),
      );
    }
    const [x, y, z] = at(99, 5, 2);
    fastener(both, x, y, z);
  }
}

function goalieHardware(both) {
  // Webbing and metal cage anchors on the keeper's rigid mask.
  for (const y of [-42, 15]) {
    const path = [
      [113, y, -12],
      [111, y, -45],
      [98, y, -80],
      [76, y, -112],
      [44, y, y < 0 ? -135 : -141],
      [0, y, y < 0 ? -143 : -149],
    ];
    for (const sign of [-1, 1])
      stitching(
        both,
        path.map(([x, y, z]) => [x, y + sign * 6, z]),
        6,
        0.62,
        "steel",
      );
    fastener(both, 115, y, -12, 4.9);
    const frame = [
      [111, y - 13, -52],
      [111, y + 13, -52],
      [110, y + 15, -49],
      [107, y + 15, -40],
      [107, y - 15, -40],
      [111, y - 15, -49],
      [111, y - 13, -52],
    ];
    both("steel", sweep(frame, 1.75, 7));
  }
  for (const [x, y, z] of [
    [98, 14, 66],
    [89, -56, 73],
  ]) {
    both(
      "vinyl",
      pad([x - 3, y, z - 12], [x, y, z + 9], 8, 6, [0, 1, 0], 10, 3),
    );
    fastener(both, x + 5, y, z - 4, 4.2);
  }
  for (const [x, y, z] of [
    [108, 0, 23],
    [104, -32, 25],
    [87, -76, 46],
  ]) {
    const loop = samples(15, (i) => [
      x + 1,
      y + 8.6 * Math.cos((tau * i) / 14),
      z + 9.2 * Math.sin((tau * i) / 14),
    ]);
    both("shell", sweep(loop, 1.65, 6));
  }
}

export function proHelmet(put, both, low, goalie) {
  const scale = (fn) =>
    goalie ? fn : (mat, g) => fn(mat, g.scale(0.946, 0.943, 0.954));
  proShell(scale(put), scale(both), low, goalie);
  trim(put, both, low, goalie);
  if (!goalie) {
    straps(put, both, low);
    halfVisor(put, both, low);
  } else if (!low) goalieHardware(both);
}
