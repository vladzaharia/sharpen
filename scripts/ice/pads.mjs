import { stitching } from "./alternate-gear-shapes.mjs";
import {
  pad as block,
  mix,
  reflect,
  shell,
  loft as surface,
  sweep,
} from "./gear-geometry.mjs";
import { loft, pow } from "./loft.mjs";

// The toe bends separately from the upright pad. All dimensions follow the
// ankle and knee, so the pads crease at the boot in a butterfly.
export function pads(add, low, pro = false) {
  if (pro) return professionalPads(add, low);
  for (const [s, m] of [
    ["L", 1],
    ["R", -1],
  ]) {
    const shin = `shin${s}`;
    const pad = (bone, material, sections, dx = 0) => {
      add(
        bone,
        material,
        loft(sections, low ? 12 : 24, ([y, w, d, z, slant = 0], t) => {
          const a = t * 2 * Math.PI;
          const x = pow(Math.sin(a), 0.26);
          const front = pow(Math.cos(a), 0.26);
          return {
            xyz: [x * w + dx, y + m * x * slant, z + d * front],
            shade: 0.88 + 0.12 * front,
          };
        }),
      );
    };
    pad(shin, "leather", [
      [-0.421, 0.111, 0.076, 0.014],
      [-0.356, 0.13, 0.091, 0.018],
      [0.159, 0.13, 0.085, 0.015],
      [0.178, 0.107, 0.059, 0.031],
    ]);
    pad(shin, "white", [
      [-0.435, 0.102, 0.043, 0.09],
      [-0.425, 0.127, 0.059, 0.088],
      [-0.393, 0.136, 0.062, 0.095],
      [-0.318, 0.139, 0.06, 0.109],
      [-0.085, 0.139, 0.062, 0.113],
      [0.005, 0.14, 0.067, 0.107],
      [0.126, 0.14, 0.064, 0.089],
      [0.197, 0.137, 0.063, 0.071],
      [0.208, 0.13, 0.052, 0.071],
      [0.211, 0.004, 0.015, 0.071],
    ]);
    pad(`foot${s}`, "white", [
      [-0.045, 0.113, 0.094, 0.127],
      [-0.04, 0.124, 0.116, 0.129],
      [0.023, 0.13, 0.112, 0.121],
      [0.061, 0.131, 0.073, 0.088],
      [0.071, 0.117, 0.042, 0.081],
    ]);
    pad(shin, "team", [
      [-0.295, 0.137, 0.064, 0.111, 0.065],
      [-0.188, 0.137, 0.064, 0.115, 0.065],
    ]);
    pad(shin, "trim", [
      [-0.176, 0.136, 0.064, 0.115, 0.065],
      [-0.149, 0.136, 0.064, 0.115, 0.065],
    ]);
    pad(shin, "black", [
      [0.103, 0.137, 0.068, 0.093, -0.018],
      [0.143, 0.136, 0.066, 0.088, -0.018],
    ]);
    if (low) continue;
    for (const i of [-1, 1]) {
      pad(
        shin,
        "white",
        [
          [-0.389, 0.014, 0.018, 0.147],
          [-0.29, 0.017, 0.021, 0.16],
          [0, 0.017, 0.021, 0.161],
          [0.177, 0.016, 0.021, 0.131],
          [0.193, 0.014, 0.017, 0.119],
        ],
        i * 0.117,
      );
    }
    for (const y of [-0.061, -0.009, 0.043]) {
      pad(shin, "tape", [
        [y, 0.095, 0.009, 0.167],
        [y + 0.01, 0.099, 0.018, 0.171],
        [y + 0.042, 0.098, 0.018, 0.168],
        [y + 0.049, 0.095, 0.01, 0.162],
      ]);
    }
  }
}

// Pad dimensions in millimetres, relative to the knee and ankle respectively.
// Each station records height, half-width, front and back. The ski-like bow
// follows the shin and breaks at the boot, whose toe turns with the skate.
const upright = [
  [-435, 103, 133, 57],
  [-428, 124, 146, 44],
  [-411, 129, 152, 36],
  [-393, 130, 157, 34],
  [-318, 138, 169, 46],
  [-189, 139, 174, 49],
  [-85, 139, 175, 51],
  [5, 140, 174, 40],
  [61, 140, 167, 32],
  [126, 140, 153, 25],
  [189, 138, 137, 15],
  [201, 136, 133, 14],
  [208, 130, 123, 21],
  [211, 121, 112, 32],
];
const boot = [
  [-45, 113, 221, 33],
  [-41, 123, 235, 17],
  [-36, 126, 241, 13],
  [-23, 128, 242, 11],
  [6, 130, 240, 9],
  [23, 130, 233, 9],
  [36, 131, 219, 11],
  [53, 131, 186, 14],
  [61, 131, 161, 15],
  [68, 126, 142, 25],
  [71, 117, 123, 39],
];

function interpolate(rows, y) {
  const i = rows.findIndex(([level]) => level >= y);
  if (i < 0) return rows.at(-1);
  if (!i) return rows[0];
  const a = rows[i - 1],
    b = rows[i];
  return b.map((value, j) => mix(a[j], value, (y - a[0]) / (b[0] - a[0])));
}

// Sample the shell's actual cross-section at every panel break. Both the
// cut panels and their binding then follow the same curved striking face.
function contoured(put, profile, low) {
  const arc = (x) => (low ? 0.45 : 4) * (x / 120) ** 2;
  const stations = low
    ? profile.filter((_, i) => !i || i % 2 === 1 || i === profile.length - 1)
    : profile;
  const shape = stations.map(([y, w, front, back]) => {
    const xs = low
      ? [0, w - 14]
      : [0, 24, 55, 78, 94, 108].map((x) => ((w - 14) * x) / 108);
    const half = [
      ...xs.map((x) => [x, front - arc(x), 1]),
      ...(low
        ? [
            [w, front - 16, 0.85],
            [w, back + 9, 0.74],
            [w - 9, back, 0.66],
          ]
        : [
            [w - 8, front - 6, 0.98],
            [w - 3, front - 11, 0.95],
            [w, front - 21, 0.92],
            [w, back + 16, 0.84],
            [w - 3, back + 7, 0.76],
            [w - 11, back, 0.68],
            [w - 18, back - 1, 0.63],
          ]),
    ];
    // The toe narrows behind the forefoot to let the cap turn under the
    // upright piece on deep knee bends.
    const row = half.map(([x, z, shade]) => {
      const heel =
        profile === boot
          ? Math.max(0, (front - z - 40) / (front - back - 40))
          : 0;
      return [x * (1 - 0.34 * heel ** 2), y, z, shade];
    });
    return [
      ...row,
      ...row
        .slice(1)
        .reverse()
        .map(([x, ...p]) => [-x, ...p]),
    ];
  });
  put("white", surface(shape, true, true));
  const at = (x, y, rise = 0) => [
    x,
    y,
    interpolate(stations, y)[2] - arc(x) + rise,
  ];
  const cut = (paint, edges, lift = 1.1) => {
    const heights = new Set(edges.map(([y]) => y));
    // Subdivide long diagonals so the thread-thin separation between layers
    // survives the chord across the bowed surface.
    if (!low) {
      for (let i = 1; i < edges.length; i++) {
        const [y0, l0, r0] = edges[i - 1],
          [y1, l1, r1] = edges[i];
        const steps = Math.ceil(
          Math.max(Math.abs(l1 - l0), Math.abs(r1 - r0)) / 23,
        );
        for (let j = 1; j < steps; j++) heights.add(mix(y0, y1, j / steps));
      }
    }
    for (const [y] of stations)
      if (y > edges[0][0] && y < edges.at(-1)[0]) heights.add(y);
    const steps = low ? [0, 0.5, 1] : [0, 0.06, 0.26, 0.5, 0.74, 0.94, 1];
    put(
      paint,
      surface(
        [...heights]
          .sort((a, b) => a - b)
          .map((y) => {
            const [, l, r] = interpolate(edges, y);
            return steps.map((t) => [
              ...at(mix(l, r, t), y, lift),
              t === 0 || t === 1 ? 0.8 : 1,
            ]);
          }),
        false,
      ),
    );
  };
  return { at, cut };
}

function strikingFace(put, low) {
  const { at, cut } = contoured(put, upright, low);
  // A matching pair of swept inlays. Channel breaks wrap toward the inside
  // of the legs, leaving the unbroken outer roll available for sliding.
  cut("vinyl", [
    [-386, 86, 92],
    [-292, 12, 99],
    [-238, -43, 99],
    [-164, -115, 17],
    [-117, -112, -78],
  ]);
  cut(
    "team",
    [
      [-373, 84, 89],
      [-286, 18, 93],
      [-237, -34, 93],
      [-161, -108, 1],
      [-121, -109, -83],
    ],
    2.0,
  );
  cut(
    "trim",
    [
      [-237, 94, 99],
      [-213, 62, 99],
      [-130, -95, -24],
      [-105, -114, -78],
      [-88, -113, -109],
    ],
    2.7,
  );
  cut("trim", [
    [-56, 94, 101],
    [39, 66, 101],
    [124, 76, 101],
    [190, 95, 100],
  ]);
  if (low) return;

  cut(
    "tape",
    [
      [-337, -67, -63],
      [-301, -45, -27],
      [-160, 98, 102],
      [-147, 100, 102],
    ],
    0.83,
  );
  cut(
    "tape",
    [
      [-58, -109, -104],
      [-26, -87, -69],
      [114, 16, 44],
      [191, 94, 96],
    ],
    0.95,
  );
  // Thin secondary insert along the edge of the lower graphic.
  cut(
    "trim",
    [
      [-327, 90, 94],
      [-301, 79, 98],
      [-277, 79, 98],
      [-250, 94, 99],
    ],
    2.8,
  );
  cut(
    "vinyl",
    [
      [42, 84, 98],
      [109, 80, 98],
      [173, 97, 99],
    ],
    2.2,
  );

  const rail = [
    [-412, 97],
    [-391, 111],
    [-318, 115],
    [-189, 116],
    [-85, 116],
    [5, 116],
    [61, 116],
    [126, 116],
    [183, 114],
    [195, 104],
  ];
  const roll = (dx, z) => rail.map(([y, x]) => at(x + dx, y, z));
  put("tape", sweep(roll(-14, 1.6), 3, 7));
  put("white", sweep(roll(0, 3.3), 13.3, 16, [1, 0, 0], 12, 0.66, true));
  put("team", sweep(roll(0, 15), 2.2, 7));
  stitching(put, roll(-5, 14.9), 9, 0.82, "tape");

  const inside = rail.map(([y, x]) => at(-x - 5, y, 0.6));
  const bound = [
    ...inside,
    at(-94, 201),
    at(-31, 201),
    at(31, 201),
    at(93, 201),
    at(115, 194),
  ];
  put("tape", sweep(bound, 4, 9));
  const inset = inside.map(([x, y]) => at(x + 7, y, 1));
  stitching(
    put,
    [...inset, at(-90, 194, 1), at(0, 194, 1), at(89, 194, 1)],
    8,
    0.91,
    "tape",
  );
  // A bevel and a binding cord run around the curved boot break.
  const lower = [
    [-105, -404],
    [-88, -410],
    [-46, -411],
    [6, -411],
    [69, -408],
    [101, -404],
  ];
  put(
    "tape",
    sweep(
      lower.map(([x, y]) => at(x, y, 1)),
      3,
      7,
    ),
  );
  stitching(
    put,
    lower.map(([x, y]) => at(x, y + 7, 1)),
    8,
    0.88,
    "tape",
  );
  for (const side of [-1, 1]) {
    const welt = upright
      .slice(1, -1)
      .map(([y, w, , back]) => [side * (w - 2.6), y, back + 21]);
    put("tape", sweep(welt, 2.35, 7));
    const back = upright
      .slice(1, -1)
      .map(([y, w, , z]) => [side * (w - 12), y, z - 0.6]);
    put("white", sweep(back, 3.25, 7));
    const sidePanel = upright
      .slice(2, -2)
      .map(([y, w, front]) => [side * (w - 1.3), y, front - 26]);
    put("tape", sweep(sidePanel, 1.8, 6));
    // A narrow pull edge and return seam for the wrap-around outer facing.
    if (side > 0) {
      const wrap = [
        [-349, 22],
        [-311, 29],
        [-189, 63],
        [-85, 76],
        [5, 79],
        [61, 68],
        [126, 43],
        [182, 24],
      ];
      const trace = wrap.map(([y, step]) => {
        const [, w, , back] = interpolate(upright, y);
        return [w - 0.8, y, back + step];
      });
      put("trim", sweep(trace, 2.6, 7));
      stitching(
        put,
        trace.map(([x, y, z]) => [x + 1.2, y, z + 7]),
        9,
        0.94,
        "tape",
      );
    }
  }
}

function legChannel(put, low) {
  // Recessed calf liner, with separate medial and lateral calf wings.
  put(
    "weave",
    shell(
      [
        [-421, 76, 71, -46, 0.6],
        [-365, 82, 75, -64, 0.72],
        [-270, 88, 83, -89, 0.82],
        [-148, 93, 94, -97, 0.8],
        [-64, 98, 87, -97, 0.76],
        [32, 92, 80, -74, 0.63],
        [186, 94, 69, 4, 0.66],
      ],
      low ? 8 : 20,
      0.5,
    ),
  );
  for (const side of [-1, 1]) {
    const x = side * (side < 0 ? 101 : 107);
    const wing = [
      [-409, 14, 55, -31, 0.75],
      [-395, 20, 60, -54, 0.91],
      [-346, 23, 66, -65, 0.97],
      [-208, 25, 70, -74, 1],
      [-146, 24, 79, -77, 1],
      [-112, 22, 87, -69, 0.96],
      [-97, 16, 81, -47, 0.89],
    ];
    put("white", shell(wing, low ? 8 : 20, 0.44).translate(x / 1000, 0, 0));
    if (!low) {
      const edge = wing.map(([y, w, , back]) => [x + side * (w - 7), y, back]);
      put("tape", sweep(edge, 3.25, 7));
      stitching(
        put,
        edge.map(([x, y, z]) => [x - side * 6, y, z - 0.4]),
        9,
        0.87,
        "weave",
      );
      put(
        "tape",
        sweep(
          wing.map(([y, w, , z]) => [x - side * (w - 6), y, z]),
          2.6,
          7,
        ),
      );
    }
  }
  // Broad knee landing on the inside and a shorter stabilizer outside.
  put(
    "white",
    block([-106, -87, -7], [-106, 70, -5], 27, 70, [1, 0, 0], low ? 8 : 20, 10),
  );
  put(
    "tape",
    block([110, -77, 0], [110, 49, 2], 18, 59, [1, 0, 0], low ? 8 : 16, 9),
  );
  if (!low) {
    put(
      "vinyl",
      block([-81, -79, -11], [-81, 64, -9], 7, 56, [1, 0, 0], 16, 6),
    );
    put(
      "tape",
      sweep(
        [
          [-124, -75, -72],
          [-126, -57, -76],
          [-126, 53, -74],
          [-122, 62, -71],
        ],
        3,
        7,
      ),
    );
    put(
      "white",
      sweep(
        [
          [-127, -73, -58],
          [-132, -49, -55],
          [-132, 44, -52],
          [-126, 63, -48],
        ],
        2.9,
        7,
      ),
    );
  }
  // The elastic webbing bows behind the leg and returns to a sewn tab.
  for (const [y, drop, width] of [
    [-21, 47, 23],
    [-264, 18, 19],
  ]) {
    const path = [
      [-116, y, -50],
      [-108, y, -74],
      [-79, y - drop * 0.08, -84],
      [-46, y - drop * 0.27, -95],
      [0, y - drop * 0.51, -103],
      [47, y - drop * 0.77, -96],
      [88, y - drop * 0.98, -83],
      [113, y - drop, -69],
      [122, y - drop, -40],
    ];
    const across = [0, 1, 0];
    put("white", sweep(path, width, low ? 5 : 12, across, 4, 0.44, true));
    if (low) continue;
    for (const s of [-1, 1]) {
      const piping = path
        .slice(1, -1)
        .map(([x, h, z]) => [x, h + (width - 4) * s, z - 3.7]);
      put("tape", sweep(piping, 1.25, 5));
    }
    const tab = path.slice(1, 4).map(([x, h, z]) => [x, h, z - 5]);
    put("tape", sweep(tab, width + 1, 10, across, 2.5, 0.4, true));
    const top = y + width + 3,
      bottom = y - width - 7;
    put(
      "vinyl",
      sweep(
        [
          [-88, bottom, -90],
          [-92, bottom + 3, -89],
          [-92, top - 3, -88],
          [-88, top, -89],
          [-78, top, -92],
          [-75, top - 3, -93],
          [-75, bottom + 3, -94],
          [-78, bottom, -94],
          [-88, bottom, -90],
        ],
        2.4,
        7,
      ),
    );
    put(
      "white",
      sweep(
        [
          [-83, y - 2, -96],
          [-65, y - 6, -98],
          [-53, y - 10, -101],
        ],
        width * 0.76,
        10,
        across,
        2,
        0.46,
        true,
      ),
    );
  }
}

function toeCap(put, low) {
  const { at, cut } = contoured(put, boot, low);
  cut(
    "trim",
    [
      [-35, 79, 97],
      [6, 87, 101],
      [23, 91, 100],
      [52, 96, 99],
    ],
    1.6,
  );
  if (low) return;
  const lip = [
    [-108, 18],
    [-109, -22],
    [-101, -34],
    [-69, -36],
    [0, -36],
    [69, -36],
    [101, -34],
    [109, -22],
    [108, 18],
  ];
  put(
    "tape",
    sweep(
      lip.map(([x, y]) => at(x, y, 0.9)),
      3,
      8,
    ),
  );
  stitching(
    put,
    lip.map(([x, y]) => at(0.95 * x, y + 6, 0.6)),
    7,
    0.82,
    "tape",
  );
  for (const s of [-1, 1]) {
    const ridge = boot
      .slice(1, -2)
      .map(([y, w, z]) => [s * (w - 13), y, z - 5]);
    put("white", sweep(ridge, 4.25, 10));
    put(
      "tape",
      sweep(
        boot
          .slice(1, -1)
          .map(([y, w, front]) => [s * (w - 1.85), y, front - 32]),
        2.3,
        7,
      ),
    );
  }
  put("vinyl", block([-34, -39, 216], [34, -39, 216], 5, 13, [0, 1, 0]));
  for (const x of [-15, 15]) {
    put(
      "white",
      sweep(
        [
          [x, -40, 217],
          [x, -42, 210],
          [-x, -42, 176],
          [-x, -39, 146],
        ],
        2.5,
        8,
      ),
    );
  }
}

function professionalPads(add, low) {
  const pair = (joint) => (paint, geometry) => {
    const right = reflect(geometry.clone());
    add(`${joint}L`, paint, geometry);
    add(`${joint}R`, paint, right);
  };
  const shin = pair("shin");
  strikingFace(shin, low);
  legChannel(shin, low);
  toeCap(pair("foot"), low);
}
