import { stitching, tau } from "./alternate-gear-shapes.mjs";
import {
  loft,
  mix,
  reflect,
  ring,
  round,
  samples,
  shell,
  sweep,
} from "./gear-geometry.mjs";

// The blade has a short rocker at each end, with a flat central patch
// exactly 120 mm below the ankle. Tube and moulded holders share this datum.
function runner(put, low, goalie, toon) {
  const heel = goalie ? -104 : -97;
  const tip = goalie ? 205 : 199;
  const z = low
    ? [heel, -64, 129, 182, tip]
    : [heel, heel + 6, -80, -64, 129, 159, 179, 191, tip];
  function rail(y0, y1, w) {
    return loft(
      z.map((v) => {
        const rocker =
          9 * (Math.max(0, -v - 64) / 38) ** 2 +
          18 * (Math.max(0, v - 129) / 74) ** 2;
        return ring(low ? 4 : 8, (a) => {
          const t = 0.5 - 0.5 * round(Math.cos(a), 0.42);
          return [
            w * round(Math.sin(a), 0.42),
            mix(y0, y1, t) + rocker * (1 - 0.45 * t),
            v,
            0.75 + t * 0.25,
          ];
        });
      }),
      true,
      true,
    );
  }
  put("steel", rail(-120, -96, toon ? 4.6 : 2.1));
  if (toon) {
    put("white", rail(-104, -86, 14));
    for (const upper of [
      [
        [-94, 12, -22, -90],
        [-78, 20, -24, -84],
        [-58, 32, 1, -84],
        [-45, 45, 14, -87],
      ],
      [
        [-94, 12, 177, 85],
        [-82, 17, 190, 88],
        [-67, 34, 188, 76],
        [-46, 56, 188, 62],
      ],
    ])
      put("white", shell(upper, low ? 6 : 14, 0.61));
    if (!low) {
      for (const z of [-58, 153]) {
        put(
          "team",
          sweep(
            [
              [-31, -66, z],
              [31, -66, z],
            ],
            9,
            14,
            [0, 1, 0],
            11,
            0.86,
            true,
          ),
        );
        put(
          "steel",
          sweep(
            [
              [-33, -66, z],
              [33, -66, z],
            ],
            5.5,
            12,
            [0, 1, 0],
            7,
            0.86,
            true,
          ),
        );
      }
    }
  } else {
    put(
      "steel",
      sweep(
        [
          [0, -89, heel, 0.58],
          [0, -96, -81],
          [0, -96, -59],
          [0, -96, 141],
          [0, -91, 177],
          [0, -83, tip, 0.41],
        ],
        8.5,
        low ? 5 : 12,
        [1, 0, 0],
        8.5,
        1,
        true,
      ),
    );
    for (const [center, r] of [
      [-62, 24],
      [81, 17],
      [154, 19],
    ]) {
      put(
        "steel",
        shell(
          [
            [-96, 7, center + 14, center - 14, 0.7],
            [-86, 11, center + 12, center - 14],
            [-63, r * 0.79, center + r, center - r],
            [-54, r + 5, center + r + 5, center - r - 5],
          ],
          low ? 6 : 12,
          0.87,
        ),
      );
      if (!low)
        put(
          "steel",
          shell(
            [
              [-61, r + 2, center + r + 3, center - r - 5, 0.58],
              [-56, r + 10, center + r + 9, center - r - 11],
              [-52, r + 11, center + r + 10, center - r - 12, 0.68],
            ],
            16,
            0.77,
          ),
        );
    }
  }
}

function upper(put, both, low, toon) {
  const n = low ? 10 : 28;
  const power = toon ? 0.63 : 0.76;
  const body = toon
    ? [
        [-39, 81, 211, -104, 0.77],
        [-23, 84, 215, -103],
        [-5, 84, 211, -101],
        [11, 81, 194, -99],
        [25, 78, 161, -96],
        [42, 76, 122, -93],
        [63, 76, 94, -89],
        [84, 79, 82, -86],
        [96, 79, 81, -85],
      ]
    : [
        [-40, 61, 208, -97, 0.72],
        [-24, 62, 212, -99],
        [-8, 61, 200, -99],
        [5, 59, 172, -96],
        [22, 57, 130, -93],
        [42, 58, 93, -88],
        [60, 60, 76, -79],
        [81, 64, 66, -74],
        [104, 65, 62, -72],
      ];
  const point = ([y, w, front, back], a, d = 0) => [
    (w + d) * round(Math.sin(a), power),
    y,
    (front + back + (front - back + 2 * d) * round(Math.cos(a), power)) / 2,
  ];
  const sole = toon
    ? [
        [-60, 67, 200, -101, 0.66],
        [-54, 78, 213, -106, 0.95],
        [-42, 84, 216, -106],
        [-36, 83, 213, -104, 0.78],
      ]
    : [
        [-58, 52, 198, -90, 0.68],
        [-54, 60, 210, -97],
        [-44, 64, 213, -101],
        [-38, 62, 211, -99, 0.87],
      ];
  put(toon ? "black" : "hide", shell(sole, n, power));
  put(
    toon ? "trim" : "suede",
    shell(
      sole.slice(1, 3).map(([y, w, f, b]) => [y, w + 1, f + 1, b - 1]),
      n,
      power,
      false,
    ),
  );
  put(
    toon ? "shell" : "hide",
    shell(
      body.filter((_, i) => !low || ![2, 5, 7].includes(i)),
      n,
      power,
    ),
  );
  const rim = body.at(-1);
  const roll = [
    [rim[0] - 22, rim[1] + 4, rim[2] + 8, rim[3] - 9, 0.82],
    [rim[0] - 11, rim[1] + 7, rim[2] + 7, rim[3] - 10],
    [rim[0] + 2, rim[1] + 2, rim[2] + 2, rim[3] - 3],
    [rim[0] + 4, rim[1] - 8, rim[2] - 6, rim[3] + 7, 0.52],
  ];
  put(toon ? "black" : "saddle", shell(roll, n, power, false));
  put(
    toon ? "rubber" : "hide",
    shell(
      [
        [rim[0] + 0.6, rim[1] - 2, rim[2] - 4, rim[3] + 4, 0.37],
        [rim[0] + 1.7, rim[1] - 8, rim[2] - 8, rim[3] + 8, 0.28],
      ],
      n,
      power,
    ),
  );
  if (low) return;
  if (toon)
    put(
      "stripe",
      shell(
        roll.slice(0, 2).map(([y, w, f, b]) => [y, w + 1, f + 1, b - 1]),
        n,
        power,
        false,
      ),
    );
  else {
    const welt = samples(72, (i) => point(sole[2], (tau * i) / 71, 1.5));
    stitching(put, welt, 10, 1.14);
    const lip = samples(41, (i) => point(roll[1], (tau * i) / 40, 1.3));
    stitching(put, lip, 10, 0.94);
  }

  const toeEnd = [1.05, 1.04, 0.96, 0.72, 0.32];
  const toe = body
    .slice(0, 5)
    .map((row, j) =>
      samples(17, (i) => point(row, (i / 8 - 1) * toeEnd[j], 3.4)),
    );
  put(toon ? "black" : "saddle", loft(toe, false));
  const toeSeam = body.slice(0, 5).map((row, j) => point(row, toeEnd[j], 4.2));
  both(toon ? "stripe" : "hide", sweep(toeSeam, toon ? 3 : 2.2, 7));
  if (!toon) {
    const stitches = body
      .slice(0, 5)
      .map((row, j) => point(row, toeEnd[j] - 0.062, 4.5));
    stitching(both, stitches, 8, 1.1);
  }

  // A quarter panel wraps around the heel. The vintage panel has a
  // leather welt, while the cartoon panel carries a bright band.
  const seam = [1.79, 1.83, 1.97, 2.1, 2.22, 2.28, 2.19, 2.09];
  const quarter = body
    .slice(0, -1)
    .map((row, i) =>
      samples(17, (j) =>
        point(row, Math.PI + (Math.PI - seam[i]) * (j / 8 - 1), 3.2),
      ),
    );
  put(toon ? "team" : "saddle", loft(quarter, false));
  const edge = body.slice(0, -1).map((row, i) => point(row, seam[i], 4));
  both(toon ? "black" : "hide", sweep(edge, toon ? 5.7 : 2.1, 7));
  if (toon) {
    const stripe = body
      .slice(0, -1)
      .map((row, i) => [
        point(row, seam[i] + 0.07, 5.1),
        point(row, seam[i] + 0.26, 5.1),
      ]);
    both("trim", loft(stripe, false));
  } else {
    stitching(
      both,
      body.slice(0, -1).map((row, i) => point(row, seam[i] + 0.08, 4.3)),
      8,
      1.16,
    );
    const backstay = body
      .slice(0, -1)
      .map((row) =>
        samples(5, (j) => point(row, Math.PI + 0.075 * (j - 2), 5.3)),
      );
    put("hide", loft(backstay, false));
  }
}

function lacing(put, both, low, toon) {
  // The cross-laces follow the rising tongue from the toe to the ankle.
  const tongue = toon
    ? [
        [0, 20, 160, 0.85],
        [0, 34, 139],
        [0, 57, 104],
        [0, 81, 84],
        [0, 103, 79],
        [0, 108, 74, 0.79],
      ]
    : [
        [0, 4, 169, 0.86],
        [0, 20, 133],
        [0, 41, 96],
        [0, 59, 79],
        [0, 80, 68],
        [0, 107, 63],
        [0, 117, 61, 0.74],
      ];
  put(
    toon ? "black" : "saddle",
    sweep(
      tongue,
      toon ? 43 : 32,
      low ? 6 : 14,
      [1, 0, 0],
      toon ? 14 : 9,
      0.58,
      true,
    ),
  );
  const holes = toon
    ? [
        [44, 16, 163],
        [46, 36, 125],
        [46, 61, 89],
        [43, 87, 75],
      ]
    : [
        [34, 2, 168],
        [35, 11, 144],
        [36, 21, 119],
        [37, 34, 96],
        [37, 49, 78],
        [36, 66, 64],
        [34, 84, 57],
        [34, 99, 56],
      ];
  const lace = toon ? "white" : "cream";
  if (!low) {
    both(
      toon ? "team" : "hide",
      sweep(holes, toon ? 13 : 10, 10, [1, 0, 0], toon ? 8 : 7, 0.56, true),
    );
    for (const [x, y, z] of holes) {
      both(
        toon ? "trim" : "steel",
        sweep(
          [
            [x, y - 7, z - 5],
            [x, y + 6, z + 5],
          ],
          toon ? 9 : 5.8,
          10,
          [1, 0, 0],
          toon ? 9 : 5.8,
          1,
          true,
        ),
      );
    }
  }
  const route =
    !toon && low ? holes.filter((_, i) => [0, 2, 4, 6, 7].includes(i)) : holes;
  for (let i = 1; i < route.length; i++) {
    const [x0, y0, z0] = route[i - 1],
      [x1, y1, z1] = route[i];
    for (const s of [-1, 1]) {
      const rise = toon ? 12 : 9;
      const middle = toon ? 28 : 20;
      put(
        lace,
        sweep(
          samples(low ? 3 : 5, (j) => {
            const t = j / (low ? 2 : 4),
              arc = Math.sin(Math.PI * t) ** 0.78;
            return [
              s * mix(x0, -x1, t),
              mix(y0, y1, t) + mix(5, rise + s * 1.5, arc),
              mix(z0, z1, t) + mix(6, middle + s * 2, arc),
            ];
          }),
          toon ? 7.1 : 3.2,
          low ? 4 : 7,
          [0, 1, 0],
          toon ? 5 : 2.5,
          0.76,
        ),
      );
    }
  }
  if (low || toon) return;
  both(
    "cream",
    sweep(
      [
        [0, 101, 81],
        [22, 111, 86],
        [48, 100, 78],
        [42, 93, 78],
        [12, 96, 85],
        [-3, 101, 85],
        [-31, 81, 92],
        [-45, 71, 88],
      ],
      3.2,
      7,
      [0, 1, 0],
      2.7,
      0.72,
      true,
    ),
  );
}

export function alternateSkate(put, low, goalie, toon) {
  const both = (mat, g) => {
    // The right-foot sink mirrors its input in place.
    const opposite = reflect(g.clone());
    put(mat, g);
    put(mat, opposite);
  };
  runner(put, low, goalie, toon);
  upper(put, both, low, toon);
  lacing(put, both, low, toon);
}
