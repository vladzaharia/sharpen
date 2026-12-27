import { clamp, loft, pow, smooth } from "./loft.mjs";

const tau = 2 * Math.PI;

function shaft(add, low, goalie) {
  const h = goalie ? 1298 / 1000 : 1442 / 1000;
  const neck = goalie ? 0.63 : 0.21;
  // Broad faces against the palms, a narrower rounded edge along the shaft.
  function piece(name, rows, skew = 0) {
    add(
      "stick",
      name,
      loft(rows, low ? 8 : 16, ([y, w, d], t) => {
        const angle = t * tau;
        const x = pow(Math.sin(angle), 0.35);
        const z = pow(Math.cos(angle), 0.35);
        return {
          xyz: [x * w * 0.001, y + skew * z, z * d * 0.001],
          shade: 0.91 + 0.07 * z,
        };
      }),
    );
  }
  piece("carbon", [
    [0.012, 8, 15],
    [0.047, 8, 19],
    [0.105, 9, 16],
    [neck, 12, 15],
    [h - 0.12, 12, 15],
    [h - 0.015, 12, 15],
  ]);
  if (goalie) {
    piece("white", [
      [0.024, 9, 24],
      [0.085, 10, 38],
      [0.505, 12, 39],
      [0.555, 13, 38],
      [0.605, 13, 18],
      [0.626, 13, 15],
    ]);
    piece(
      "black",
      [
        [0.14, 10.9, 39.3],
        [0.34, 11.9, 39.6],
      ],
      0.03,
    );
    piece(
      "trim",
      [
        [0.38, 12.1, 39.5],
        [0.42, 12.2, 39.5],
      ],
      0.03,
    );
  } else {
    piece(
      "trim",
      [
        [0.219, 12.5, 15.4],
        [0.448, 12.4, 15.4],
      ],
      0.021,
    );
    piece(
      "carbon",
      [
        [0.26, 12.7, 15.7],
        [0.425, 12.7, 15.7],
      ],
      0.021,
    );
    if (!low)
      for (let i = 0; i < 3; i++) {
        const y = 0.31 + i * 0.026;
        piece(
          i ? "white" : "trim",
          [
            [y, 13, 16],
            [y + 0.017, 13, 16],
          ],
          0.019,
        );
      }
  }
  piece(
    "steel",
    [
      [neck + 0.34, 12.3, 15.3],
      [neck + 0.363, 12.3, 15.3],
    ],
    0.021,
  );
  piece(
    "trim",
    [
      [neck + 0.375, 12.4, 15.3],
      [neck + 0.387, 12.4, 15.3],
    ],
    0.021,
  );
  // Taped grip, butt cap and finger ridges.
  piece("white", [
    [h - 0.172, 12, 15],
    [h - 0.162, 13.4, 16.3],
    [h - 0.021, 13.6, 16.6],
    [h - 0.02, 17, 19],
    [h - 0.004, 17, 19],
    [h, 15, 17],
    [h, 0.1, 0.1],
  ]);
  if (!low)
    for (let i = 0; i < 9; i++) {
      const y = h - 0.153 + i * 0.0145;
      piece(
        "tape",
        [
          [y, 13.65, 16.7],
          [y + 0.002, 14, 17.1],
          [y + 0.006, 13.65, 16.7],
        ],
        0.003,
      );
    }
}

// Z is the heel-to-toe chord. Keep the contact edge on the ice along the
// middle of the rocker. The socket and blade move independently of the hands.
function blade(add, low, goalie) {
  const depth = goalie ? 0.079 : 0.063;
  function surface(name, sections, lip = 0) {
    add(
      "blade",
      name,
      loft(sections, low ? 8 : 18, ([z, bottom, top, w], t) => {
        const a = t * tau;
        const side = pow(Math.sin(a), 0.41);
        const up = pow(-Math.cos(a), 0.38);
        const f = clamp(z / 0.29);
        const y = bottom + (top - bottom) * (0.5 + 0.5 * up);
        const curve =
          (goalie ? 0.008 : 0.018) * Math.sin(Math.PI * f) * smooth(0, 0.27, f);
        return {
          xyz: [
            side * (w + lip) + curve - (y - 0.027) * (0.044 + 0.177 * f * f),
            y,
            z,
          ],
          shade: 0.91 + 0.07 * up,
        };
      }),
    );
  }
  const profile = [
    [-0.029, 0.027, depth - 0.025, 0.001],
    [-0.024, 0.012, depth - 0.011, 0.007],
    [-0.013, 0.004, depth, 0.0095],
    [0.004, 0.001, depth + 0.003, 0.009],
    [0.035, 0, depth + 0.002, 0.0065],
    [0.09, 0, depth, 0.0055],
    [0.142, 0, depth + 0.002, 0.0052],
    [0.188, 0.001, depth + 0.005, 0.005],
    [0.229, 0.003, depth + 0.009, 0.0048],
    [0.253, 0.005, depth + 0.009, 0.0044],
    [0.27, 0.009, depth + 0.007, 0.0043],
    [0.282, 0.016, depth, 0.004],
    [0.289, 0.026, depth - 0.012, 0.0038],
    [0.29, 0.034, depth - 0.021, 0.001],
  ];
  surface("carbon", profile.slice(0, 6));
  surface("tape", profile.slice(4), 0.0008);
  if (!low)
    for (let z = 0.05; z < 0.269; z += 0.018) {
      const i = profile.findIndex((row) => row[0] > z);
      const a = profile[i - 1],
        b = profile[i];
      const row = a.map(
        (v, j) => v + ((b[j] - v) * (z - a[0])) / (b[0] - a[0]),
      );
      const [, , top, width] = row;
      surface(
        "white",
        [
          [z, row[1], top + 0.0003, width],
          [z + 0.0015, row[1], top + 0.0003, width],
        ],
        0.0013,
      );
    }
}

export function stick(add, low, goalie) {
  shaft(add, low, goalie);
  blade(add, low, goalie);
}
