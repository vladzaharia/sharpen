import { stitching, tau } from "./alternate-gear-shapes.mjs";
import { loft, mix, samples, shell, sweep } from "./gear-geometry.mjs";
import { skate } from "./gear-skate.mjs";

function quarter(put, both, { levels, point, angle, edge, goalie }) {
  const p = (i, a, d = 1.7) => point(i, a, d).slice(0, 3);
  const flat = (i, rise) => samples(53, (j) => p(i, (j * tau) / 52, rise));
  // Bound perimeter, double toe seam, and narrow leather piping at the
  // transition from the outsole into the moulded carbon quarter.
  put("vinyl", sweep(flat(2, 2.1), 1.8, 7));
  stitching(put, flat(2, 3.6), 6.8, 0.66, "leather");
  const toe = levels.filter((i) => i >= 2 && i < 9);
  both(
    "vinyl",
    sweep(
      toe.map((i) => p(i, edge(i) + 0.044, 1.4)),
      1.32,
      7,
    ),
  );
  stitching(
    both,
    toe.map((i) => p(i, edge(i) + 0.085, 1.4)),
    5.4,
    0.72,
    "leather",
  );
  for (const [i, a] of [
    [3, 0.82],
    [4, 0.72],
  ]) {
    const arc = samples(19, (j) => p(i, mix(-a, a, j / 18), 1.2));
    put("rubber", sweep(arc, 1.36, 7));
  }
  const facing = levels.filter((i) => i > 5 && i < 15);
  stitching(
    both,
    facing.map((i) => p(i, edge(i) + 0.164, 1.46)),
    6.2,
    0.82,
    "leather",
  );
  both(
    "vinyl",
    sweep(
      facing.map((i) => p(i, edge(i) + 0.205, 1)),
      1.1,
      7,
    ),
  );
  const blade = levels.filter((i) => i >= 2 && i < 15);
  const ribbon = (start, end, offset) =>
    loft(
      blade.map((i) => [
        p(i, angle(i, start), offset),
        p(i, angle(i, end), offset),
      ]),
      false,
    );
  both("vinyl", ribbon(-9, -16, 1.7));
  both("trim", ribbon(-3, -7, 1.8));
  stitching(
    both,
    blade.map((i) => p(i, angle(i, 14), 1.7)),
    6,
    0.69,
    "leather",
  );
  both(
    "weave",
    sweep(
      blade.map((i) => p(i, angle(i, -18), 1.7)),
      1.04,
      7,
    ),
  );

  // Three stitched ribs meet at the instep, leaving a flexible ankle.
  for (const ratio of [0.32, 0.48, 0.66]) {
    const path = levels
      .filter((i) => i >= 3 && i <= 8)
      .map((i) => {
        const a = mix(edge(i) + 0.085, angle(i, 12), ratio);
        return [...p(i, a, 1), i === 3 || i === 8 ? 0.33 : 1];
      });
    both("vinyl", sweep(path, 1.71, 7, [0, 0, 1], 1.12, 0.61, true));
  }
  // Padded backstay and a low-profile wrap on the top of the heel counter.
  const rear = levels.filter((i) => i >= 3 && i <= 14);
  const back = rear.map((i) =>
    samples(7, (j) => p(i, Math.PI + (j - 3) * 0.11, 2.2)),
  );
  put("weave", loft(back, false));
  for (const k of [0, 6])
    stitching(
      put,
      back.map((row) => row[k]),
      6.5,
      0.74,
      "leather",
    );
  for (const i of [11, 12, 13]) {
    const line = samples(23, (j) => {
      const t = j / 22;
      const fade = Math.sin(t * Math.PI) ** 0.52;
      return [
        ...p(i, mix(2.09, 2 * Math.PI - 2.09, t), 0.8 + 2.1 * fade),
        0.4 + 0.6 * fade,
      ];
    });
    put("vinyl", sweep(line, 2.3, 8, [0, 1, 0], 1.8, 0.64, true));
  }
  put("weave", sweep(flat(15, 2.1), 3.14, 8, [0, 1, 0], 2.14, 0.74));
  stitching(put, flat(14, 2.3), 6, 0.77, "weave");
  if (!goalie) {
    const guard = [
      [27, 105, -94],
      [31, 121, -97],
      [31, 152, -99],
      [25, 164, -99],
      [0, 165, -101],
    ];
    both("vinyl", sweep(guard, 2.5, 8));
    stitching(
      both,
      guard.map(([x, y, z]) => [x, y, z - 2.2]),
      5.6,
      0.67,
      "leather",
    );
    const edge = [
      [15, 114, -95],
      [18, 130, -98],
      [20, 149, -100],
      [22, 154, -100],
    ];
    both("team", sweep(edge, 2.7, 8, [1, 0, 0], 1.9, 0.74, true));
    for (let i = 0; i < 4; i++) {
      const y = 118 + i * 7,
        z = -95 - i * 1.5;
      put(
        "vinyl",
        sweep(
          [
            [-9, y, z],
            [9, y, z],
          ],
          1.35,
          7,
        ),
      );
    }
  }
}

function tongue(put, both, rows, point) {
  // Reinforced eyelets lie in the changing plane of the tongue.
  rows.forEach(([, , w], i) => {
    const a = rows[Math.max(0, i - 1)],
      b = rows[Math.min(rows.length - 1, i + 1)];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const dy = (b[1] - a[1]) / length,
      dz = (b[0] - a[0]) / length;
    const hoop = samples(13, (j) => {
      const t = (j * tau) / 12,
        reach = 6.2 * Math.sin(t);
      const [x, cy, cz] = point(i, w + 6.2 * Math.cos(t), 4.9);
      return [x, cy + reach * dy, cz + reach * dz];
    });
    both("vinyl", sweep(hoop, 1.1, 6));
  });
  // The loop returns beneath the upper lace. A binding seam traces the
  // felt over the ankle and under the rolled top edge.
  const knot = [
    [41, 103, 84],
    [22, 105, 94],
    [0, 111, 99],
    [-22, 115, 102],
    [-40, 112, 94],
    [-48, 107, 85],
    [-42, 101, 81],
    [-29, 99, 91],
    [-6, 108, 102],
    [4, 110, 102],
    [23, 98, 91],
    [37, 76, 83, 0.73],
  ];
  both("white", sweep(knot, 3.4, 8, [0, 1, 0], 2.35, 0.71, true));
  put(
    "white",
    sweep(
      [
        [3, 104, 100],
        [4, 108, 105],
        [4, 112, 106],
        [2, 117, 103],
      ],
      4.6,
      9,
      [1, 0, 0],
      3.1,
      0.75,
      true,
    ),
  );
  const edge = [
    [39, 110, 83],
    [42, 132, 87],
    [42, 150, 92],
    [37, 163, 94],
    [28, 171, 96],
    [0, 173, 96],
  ];
  both("weave", sweep(edge, 2.1, 7));
  stitching(
    both,
    edge.map(([x, y, z]) => [x, y, z + 2]),
    6.2,
    0.83,
    "leather",
  );
  const inset = [
    [32, 120, 94],
    [34, 143, 99],
    [34, 156, 101],
    [24, 159, 102],
    [0, 159, 102],
  ];
  stitching(both, inset, 5.7, 0.75, "weave");
  both(
    "team",
    sweep(
      [
        [27, 123, 95],
        [22, 133, 96],
        [11, 142, 99],
      ],
      3.6,
      8,
      [0, 1, 0],
      2.1,
      0.71,
      true,
    ),
  );
}

function runner(put, both, goalie) {
  const width = goalie ? 2.4 : 1.75;
  const rocker = goalie
    ? [-103, -101, -95, -65, 130, 176, 196, 199]
    : [-97, -96, -91, -65, 130, 161, 180, 196, 202];
  const edge = rocker.map((v) => {
    const y =
      -118 +
      8 * (Math.max(0, -v - 65) / 34) ** 2 +
      17 * (Math.max(0, v - 130) / 74) ** 2;
    return [width - 0.5, y, v];
  });
  both("steel", sweep(edge, 0.74, 6, [0, 1, 0], 0.38, 0.67));
  // Retaining pins, the release recess, and the broad load-spreading
  // plates on the heel and toe towers.
  for (const [y, z, x, r] of [
    [-84, -56, 16, 5],
    [-81, 145, 19, 4.7],
  ]) {
    both(
      "leather",
      sweep(
        [
          [x - 10, y, z],
          [x + 1, y, z],
        ],
        r,
        12,
        [0, 1, 0],
        r,
        1,
        true,
      ),
    );
    both(
      "steel",
      sweep(
        [
          [x, y, z],
          [x + 1.5, y, z],
        ],
        r - 1.1,
        12,
        [0, 1, 0],
        r - 1.1,
        1,
        true,
      ),
    );
  }
  both(
    "white",
    sweep(
      [
        [15, -86, -72],
        [19, -73, -71],
        [26, -58, -69],
        [31, -48, -68],
      ],
      2.7,
      8,
    ),
  );
  both(
    "white",
    sweep(
      [
        [17, -84, 156],
        [23, -76, 162],
        [30, -70, 169],
        [34, -63, 174],
      ],
      2.5,
      8,
    ),
  );
  put(
    "white",
    shell(
      [
        [-51, 31, 11, -83, 0.78],
        [-48, 37, 12, -88],
        [-43, 39, 18, -87],
      ],
      18,
      0.71,
    ),
  );
  put(
    "white",
    shell(
      [
        [-68, 34, 188, 87, 0.78],
        [-64, 42, 191, 81],
        [-59, 44, 195, 79],
      ],
      18,
      0.71,
    ),
  );
  for (const [x, y, z] of [
    [28, -47, -49],
    [29, -47, -22],
    [27, -64, 111],
    [33, -64, 147],
    [22, -64, 174],
  ]) {
    both(
      "steel",
      sweep(
        [
          [x, y + 4, z],
          [x, y - 2, z],
          [x, y - 3, z, 0.83],
        ],
        3.1,
        9,
        [1, 0, 0],
        3.1,
        1,
        true,
      ),
    );
  }
}

export function proSkate(put, low, goalie) {
  const finish = (mat, g) =>
    put(mat === "leather" ? "weave" : mat === "black" ? "vinyl" : mat, g);
  skate(finish, low, goalie, low ? undefined : { quarter, tongue, runner });
}
