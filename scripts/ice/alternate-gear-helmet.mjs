import { cushion } from "./alternate-gear-shapes.mjs";
import { vintageHelmet } from "./alternate-gear-vintage.mjs";
import { loft, mix, ring, samples, shell, sweep } from "./gear-geometry.mjs";

function cartoon(put, both, low, goalie) {
  // All trim follows the same mould as the helmet. Latitude rings give a
  // circular profile around the ears, with extra height over the crown.
  const sphere = (a, b, r = 0) => [
    (151 + r) * Math.sin(a) * Math.cos(b),
    29 + (173 + r) * Math.sin(b),
    (157 + r) * Math.cos(a) * Math.cos(b),
  ];
  const n = low ? 16 : 36;
  put(
    "shell",
    loft(
      samples((low ? 8 : 16) + 1, (i) => {
        const b = 3.01 * (i / (low ? 8 : 16) - 0.5);
        return ring(n, (a) => [...sphere(a, b), 0.87 + 0.13 * Math.sin(b)]);
      }),
      true,
      true,
    ),
  );

  const crown = (x, t, r = 2.7) => [
    (151 + r) * Math.sin(x),
    29 + (173 + r) * Math.cos(x) * Math.sin(t),
    (157 + r) * Math.cos(x) * Math.cos(t),
  ];
  function racing(paint, offset, halfWidth) {
    const row = (v) =>
      samples(3, (i) => crown(offset + halfWidth * (i - 1), v, low ? 4 : 2.7));
    const q = low ? 8 : 15;
    put(
      paint,
      loft(
        samples(q + 1, (i) => row(mix(0.21, 3.83, i / q))),
        false,
      ),
    );
  }
  racing("stripe", 0, 0.139);
  if (!low) {
    for (const sign of [-1, 1]) racing("trim", 0.207 * sign, 0.037);
    // Two swept cooling channels either side of the racing stripe.
    for (const [from, to] of [
      [0.66, 1.23],
      [1.46, 2.18],
      [2.52, 2.99],
    ]) {
      const path = samples(7, (i) => [
        ...crown(0.55 + i * 0.018, mix(from, to, i / 6), 1),
        i === 0 || i === 6 ? 0.31 : 1,
      ]);
      both("rubber", sweep(path, 8, 7, [1, 0, 0], 3.5, 0.74, true));
    }
  }

  // Map visor and expression into the same curved surface so that the
  // eyes stay readable from each side of the rink and never leave the lens.
  const lens = (u, y, d = 0) => {
    const a = 1.32 * u;
    const rad = Math.sqrt(Math.max(0.05, 1 - ((y - 29) / 173) ** 2));
    const flare = 11 + (1 - u * u) * (8 + Math.max(0, -y) * 0.15);
    return [
      (151 * rad + d + flare) * Math.sin(a),
      y,
      (157 * rad + d + flare) * Math.cos(a),
    ];
  };
  const edge = (u, t, d = 0) => {
    const c = u * u,
      corner = c ** 6;
    return lens(
      u,
      mix(-94 + 36 * c + 25 * corner, 72 - 20 * c - 20 * corner, t),
      d,
    );
  };
  const count = low ? 14 : 28;
  const row = (t) => samples(count + 1, (i) => edge((2 * i) / count - 1, t));
  const rows = samples((low ? 5 : 9) + 1, (i) => row(i / (low ? 5 : 9)));
  put("black", loft(rows, false));
  const outline = [
    ...rows[0],
    ...rows.slice(1).map((r) => r.at(-1)),
    ...rows.at(-1).slice(0, -1).toReversed(),
    ...rows
      .slice(0, -1)
      .toReversed()
      .map((r) => r[0]),
  ];
  put(
    "rubber",
    loft(
      [outline.map(([x, y, z]) => [0.72 * x, y, 0.72 * z, 0.39]), outline],
      false,
    ),
  );
  put("rubber", sweep(outline, low ? 11 : 9, low ? 4 : 8));
  if (!low) {
    put(
      "trim",
      sweep(
        samples(count + 1, (i) => edge((2 * i) / count - 1, 1, 8)),
        4.5,
        7,
      ),
    );
    put(
      "steel",
      sweep(
        samples(count + 1, (i) => edge((2 * i) / count - 1, 0, 8)),
        2.7,
        6,
      ),
    );
  }

  // White almonds, deep pupils and off-centre single highlights.

  const lid = (t, r, d) => {
    const width = Math.sin(Math.PI * t) ** 0.64;
    return lens(0.085 + 0.572 * t, -13 + 27 * t + width * mix(-43, 20, r), d);
  };
  const q = low ? 6 : 12;
  both(
    "white",
    loft(
      samples(low ? 3 : 5, (j) =>
        samples(q + 1, (i) =>
          lid(mix(0.008, 0.992, i / q), j / (low ? 2 : 4), low ? 7 : 3.8),
        ),
      ),
      false,
    ),
  );
  // Follow the visor curvature even on the pupils, avoiding a protruding
  // profile in overhead and end-on views.
  both(
    "rubber",
    loft(
      samples(3, (j) =>
        samples(q + 1, (i) => {
          const a = mix(-1.5, 1.5, i / q);
          return lens(
            0.324 + 0.082 * Math.sin(a),
            -14 + (j - 1) * 21 * Math.cos(a),
            low ? 10 : 6.5,
          );
        }),
      ),
      false,
    ),
  );
  for (const sign of [-1, 1]) {
    const glint = lens(0.324 * sign - 0.027, -6, low ? 12 : 8);
    put("white", cushion(glint, [4.9, 5.7, 2.7], low ? 5 : 9));
  }
  if (!low) {
    both(
      "trim",
      sweep(
        samples(11, (i) => {
          const p = lid(i / 10, 1, 6);
          return [
            p[0],
            p[1] + 8,
            p[2],
            0.25 + 0.83 * Math.sin((Math.PI * i) / 10) ** 0.4,
          ];
        }),
        5,
        7,
        [0, 1, 0],
        4,
        0.79,
        true,
      ),
    );
    for (const offset of [0, 0.082])
      both(
        "steel",
        sweep(
          [
            [...lens(0.659 + offset, 27, 3), 0.21, 0.53],
            [...lens(0.719 + offset, 38, 3), 1, 0.71],
            [...lens(0.752 + offset, 43, 3), 0.65, 0.88],
          ],
          2.6,
          5,
          [0, 1, 0],
          2.1,
          0.72,
          true,
        ),
      );
  }

  // Rounded ear cups surround the visor pivot. Side profiles carry the
  // same team colours as the crown and gauntlets.
  const disc = (mat, x1, x2, r) =>
    both(
      mat,
      sweep(
        [
          [x1, -3, 1],
          [x2 - 3, -3, 1],
          [x2, -3, 1, 0.89],
        ],
        r,
        low ? 9 : 20,
        [0, 1, 0],
        r,
        1,
        true,
      ),
    );
  disc("rubber", 132, 157, 53);
  disc("shell", 155, 166, 44);
  disc("trim", 164, 170, 28);
  if (!low) {
    disc("black", 168, 173, 19);
    disc("steel", 172, 178, 10);
    for (const z of [-0.55, 0, 0.55]) {
      both(
        "rubber",
        sweep(
          [
            [...sphere(2.03 + z * 0.32, -0.27, 1), 0.44],
            sphere(2.24 + z * 0.32, -0.34, 1),
            [...sphere(2.45 + z * 0.32, -0.41, 1), 0.42],
          ],
          4.6,
          7,
          [0, 1, 0],
          3,
          0.78,
          true,
        ),
      );
    }
  }
  if (goalie) {
    // Broad lower guard and an open upper cage leave the eyes clear.
    const bar = (t, d) =>
      samples(count + 1, (i) => edge((2 * i) / count - 1, t, d));
    for (const t of [0, 0.19, 0.98])
      put("steel", sweep(bar(t, 18), 6.6, low ? 4 : 8));
    const rails = low ? [0.09, 0.72] : [0.09, 0.71, 0.88];
    for (const u of rails) {
      const path = samples(low ? 4 : 8, (i) => edge(u, i / (low ? 3 : 7), 21));
      both("steel", sweep(path, 5.5, low ? 4 : 8));
    }
    put(
      "stripe",
      shell(
        [
          [-153, 32, 90, 25],
          [-139, 63, 141, 12],
          [-109, 90, 153, 17],
          [-98, 92, 150, 42],
        ],
        low ? 10 : 20,
        0.83,
      ),
    );
    if (!low)
      for (const u of [-1, 0, 1])
        put(
          "black",
          sweep(
            [
              [u * 20, -132, 147],
              [u * 22, -112, 154],
            ],
            4.8,
            7,
            [1, 0, 0],
            4.8,
            1,
            true,
          ),
        );
  }
}

export function alternateHelmet(put, both, low, goalie, toon) {
  if (toon) cartoon(put, both, low, goalie);
  else vintageHelmet(put, both, low, goalie);
}
