import type { Product as Mark } from "../src/core/app-names.ts";
import {
  EDITIONS as colors,
  type Edition as Occasion,
} from "../src/core/editions.ts";
import {
  type Marks,
  move,
  round,
  type Shape,
} from "../src/core/icon-layers.ts";

/** Original 16-unit marks with four units of bleed. Scenes extend to [-8,24] for Android adaptive icons. */
type Point = readonly [number, number];
type Motif = readonly [number, number, number];
function polygon(
  x: number,
  y: number,
  scale: number,
  points: readonly Point[],
) {
  return (
    "M" +
    points
      .map(([a, b]) => `${round(x + a * scale)} ${round(y + b * scale)}`)
      .join("L") +
    "Z"
  );
}
function disc(x: number, y: number, r: number) {
  return `M${round(x - r)} ${y}a${r} ${r} 0 1 1 ${r * 2} 0a${r} ${r} 0 1 1 ${-r * 2} 0Z`;
}
function star(x: number, y: number, r: number, tips = 5, inside = 0.45) {
  return polygon(
    x,
    y,
    r,
    Array.from({ length: tips * 2 }, (_, i): Point => {
      const a = (i * Math.PI) / tips,
        d = i % 2 ? inside : 1;
      return [Math.sin(a) * d, -Math.cos(a) * d];
    }),
  );
}
function maple(x: number, y: number, size: number) {
  const half: Point[] = [
    [0, -8],
    [1.75, -4.6],
    [3.54, -5.62],
    [2.74, -0.36],
    [5.08, -3.12],
    [5.58, -1.7],
    [8, -2.16],
    [7.16, 0.66],
    [8.31, 1.24],
    [3.55, 5.1],
    [4.05, 6.46],
    [0.56, 5.96],
    [0.72, 8.25],
  ];
  return polygon(
    x,
    y,
    size / 16.62,
    half.concat(
      half
        .slice(1)
        .reverse()
        .map(([a, b]) => [-a, b] as const),
    ),
  );
}

function shine(x: number, y: number, s: number) {
  const d = round(s * 0.125),
    t = round(s - d);
  return `M${x} ${round(y - s)}q${d} ${t} ${s} ${s}q${-t} ${d} ${-s} ${s}q${-d} ${-t} ${-s} ${-s}q${t} ${-d} ${s} ${-s}Z`;
}
function pine(x: number, y: number, h: number) {
  return polygon(x, y, h, [
    [0, -1],
    [0.114, -0.63],
    [0.063, -0.67],
    [0.169, -0.36],
    [0.091, -0.43],
    [0.23, 0],
    [-0.23, 0],
    [-0.1, -0.43],
    [-0.17, -0.36],
    [-0.062, -0.67],
    [-0.115, -0.63],
  ]);
}
export function holidayArt(app: Mark, edition: Occasion, paths: Marks) {
  const layers: Shape[] = [];
  function add(fill: string, d: string, clip?: string) {
    layers.push(clip ? { fill, d, clip } : { fill, d });
  }
  const body = paths
    .filter((p) => !p.accent)
    .map((p) => p.d)
    .join(" ");
  const detail = paths
    .filter((p) => p.accent)
    .map((p) => p.d)
    .join(" ");
  const skate = app === "player",
    flag = app === "gameday";
  const { background, ink, accent } = colors[edition];
  const result = { background, layers, stage: 0 };
  function bevel(
    side: string,
    face: string,
    edge: string,
    shape = body + detail,
  ) {
    add(side, move(shape, 0.23, 0.55));
    add(edge, shape);
    add(face, move(shape, 0.15, 0.25), shape);
  }
  if (edition === "new-year") {
    // A mirrored countdown sphere in silver, on black and gold.
    add("#2b230f", disc(8, 6.5, 12.54));
    add("#ffcc00", "M7.76 -8H8.24V1H7.76Z");
    add("#0b0a08", disc(8, 7.01, 9.65));
    const center = disc(8, 6.78, 9.28);
    add("#fff0a6", center);
    const mirrors = [
      "#8f8b80",
      "#4a463c",
      "#f7f3e6",
      "#2a2720",
      "#6d685b",
      "#d6d0bf",
      "#57534a",
      "#aaa595",
    ];
    const facets = new Map<string, string>();
    function facet(fill: string, points: readonly Point[]) {
      facets.set(
        fill,
        (facets.get(fill) ?? "") + polygon(8, 6.78, 9.24, points),
      );
    }
    for (let row = 0; row < 7; row++) {
      const arc = (r: number, k: number): Point => {
        const latitude = (r / 7 - 0.5) * Math.PI,
          angle = (k / 7 - 0.5) * Math.PI;
        return [Math.cos(latitude) * Math.sin(angle), Math.sin(latitude)];
      };
      for (let j = 0; j < 7; j++) {
        const a = arc(row, j),
          b = arc(row + 1, j),
          c = arc(row, j + 1),
          d = arc(row + 1, j + 1);
        facet(mirrors[(row * 3 + j) % 8] ?? ink, [a, b, c]);
        facet(mirrors[(row + 3 * j + 3) % 8] ?? ink, [b, c, d]);
      }
    }
    for (const [fill, d] of facets) add(fill, d);
    result.stage = layers.length;
    add("#0b0a08", move(body + detail, 0.48, 0.99));
    add("#0b0a08", move(body + detail, 0.37, -0.37));
    add("#0b0a08", move(body + detail, -0.37, -0.37));
    bevel("#be7123", ink, "#fffaff", body);
    add("#ffd769", "M-1 8Q6 10 16 2V17H-1Z", body);
    bevel("#d17826", accent, "#fff7c7", detail);
    add("#ffefad", "M-1 17L11 0H14L3 17ZM7 17L19 0H22L10 17Z", detail);
    add(
      "#ffdf64",
      "M-1.9 -.87L-.88 -1.63L.31 .02L-.71 .71Z M14.03 1.02L15.32 -.28L16.58 .09L15.12 1.87Z M15.22 14.2L16.44 13.66L16.99 15.37L15.92 15.68Z M3.28 17.03L4.86 17.52L4.48 18.58L2.73 17.92Z M8.77 17.08L10.64 16.17L11.33 17.22L9.15 18.02Z",
    );
    add(
      "#fff0a6",
      "M-2 9.3L-.74 8.89L.07 10.37L-1.06 10.89Z M10.8 -.18L10.08 -1.81L11.3 -2L11.73 -.66Z M17 7.86L17.69 6.11L18.73 6.59L17.82 8.04Z",
    );
    add(
      "#fffafb",
      shine(12.94, 3.33, 1.92) +
        shine(0.3, 14.06, 1.64) +
        shine(7.21, -1.44, 0.92) +
        shine(16.19, 9.18, 0.88),
    );
    return result;
  }
  if (edition === "valentine") {
    function heart(x: number, y: number, r: number) {
      return move(
        "M0 1C-.32 .69 -1.08 .12 -1.08 -.42C-1.08 -1 -.42 -1.22 0 -.62C.42 -1.22 1.08 -1 1.08 -.42C1.08 .12 .32 .69 0 1Z",
        x,
        y,
        r,
      );
    }
    function candy(side: string, face: string, edge: string) {
      add(side, move(body + detail, 0.56, 0.86));
      add(side, move(body + detail, -0.34, -0.24));
      add(side, move(body + detail, 0.38, -0.32));
      bevel("#d23160", face, edge, body);
      add("#ffcbdd", "M-1 11Q9 12 16 3V16H-1Z", body);
      bevel("#aa124d", accent, "#ffc4d8", detail);
      add("#ff4768", "M-1 16L16 6V16H-1Z", detail);
    }
    // Heart-shaped skate tracks run across a lake at rose hour.
    add("#b82d54", "M-8 3Q8 -6 24 -1V17H-8Z");
    add("#fd6570", "M-8 7Q3 .59 24 0V17H-8Z");
    add("#ff9c86", "M-8 9Q5 2 24 1V17H-8Z");
    const moon: Record<Mark, Point> = {
      player: [12.32, 2.06],
      gameday: [12.62, 1.31],
      sharpening: [14.68, 0.46],
      launcher: [0.45, 0.27],
      dashboard: [14.49, 0.61],
      auth: [14.32, 0.79],
    };
    const [cx, cy] = moon[app];
    add("#ffc49b", disc(cx, cy, 4.26));
    add("#fff3cd", disc(cx, cy, 3.69));
    add("#8b284b", "M-8 6L-1 2.03L5 6L8 4L14 7L19 1L24 6V12H-8Z");
    add("#621633", "M-8 3L6 10L24 5V13H-8Z");
    for (const [x, h] of [
      [-3, 13],
      [-1.35, 9.12],
      [0.71, 6.1],
      [3, 4.9],
      [13, 2.75],
      [14.8, 4.2],
      [16.37, 6.3],
      [18.88, 10.67],
    ] as const)
      add("#400e28", pine(x, 10.51, h));
    add("#cf4a71", "M-8 10Q7 11 24 10V24H-8Z");
    add("#fa6687", "M-8 11Q7 12 24 11V24H-8Z");
    add("#ff90aa", "M-8 12H24L-8 14ZM-8 16L24 12L-8 18Z M-8 19L24 15V16Z");
    add("#fbccd6", "M-8 20L24 16V24H-8Z");
    add(
      "#fff7e3",
      "M7.96 18.54C6.36 18.21 -3.58 14.81 -2.42 12.8C-1.43 10.83 4.36 12.19 8 13.45C11.14 12.18 17.99 11.13 18.53 13C19.19 14.79 9.69 18.04 6.89 18.96L5.21 19.52C7.93 17.28 18.15 14.38 17.41 13.04C16.83 11.86 12.14 12.3 8 13.89C3.07 12.39 -.74 11.79 -1.38 13.1C-2.03 14.58 8.44 17.61 10.23 19.36Z",
    );
    result.stage = layers.length;
    candy("#6c1334", ink, "#ffffff");
    add("#e52154", heart(cx, cy + 0.36, 2.07));
    add("#ff4e75", heart(cx, cy + 0.25, 1.89));
    add(
      "#fff2e5",
      shine(round(cx - 1.08), round(cy - 0.53), 0.65) +
        shine(16.57, 13.21, 1.24) +
        shine(0.09, 15.08, 0.86),
    );
    return result;
  }
  if (edition === "thanksgiving") {
    // The last rays pick out the tops of two wheat sheaves.
    add("#9d2b2b", "M-8 -8H24V14H-8Z");
    add("#e85a28", "M-8 7Q7 -5 24 -.43V15H-8Z");
    add("#ff882b", "M-8 9Q6 1 24 2V15H-8Z");
    add("#ffc649", disc(11.82, 3.28, 4.28));
    add("#ffed9d", disc(11.82, 3.28, 3.7));
    add("#ff9b25", "M7 1.6H14L11 1.88ZM11 4L18 3.66V4.24Z");
    add("#d34222", "M-8 8Q9 2 24 7V24H-8Z");
    add("#932729", "M-8 10Q18 7 24 3V24H-8Z");
    add("#6d1d28", "M-8 6Q7 11 24 15V24H-8Z");
    add(background, "M-8 14Q11 15.43 24 7V24H-8Z");
    add(
      "#802223",
      "M-8 16Q8 16.9 24 10Q12 18 -8 18Z M-8 20Q11 19 24 13Q11 21 -8 22Z",
    );
    for (const k of [-1, 1]) {
      const stalk = (x: number, y: number): Point => [8 + k * (x - 8), y];
      add(
        "#e9851e",
        polygon(0, 0, 1, [
          stalk(4.23, 22),
          stalk(0.17, 11.25),
          stalk(-1.4, 2),
          stalk(-0.17, 11.32),
          stalk(3.68, 22),
        ]),
      );
      add(
        "#ff9b1d",
        polygon(0, 0, 1, [
          stalk(3.86, 22),
          stalk(1.94, 18.1),
          stalk(-0.93, 15.97),
          stalk(-3.59, 11.73),
          stalk(-2.46, 15.88),
          stalk(0.97, 18.47),
        ]),
      );
      for (let i = 0; i < 6; i++) {
        const x = -1.24 + 0.26 * i,
          y = 3.91 + i * 1.33;
        const seed = (u: number) =>
          polygon(0, 0, 1, [
            stalk(x, y),
            stalk(x + u * 0.93 - 0.21, y - 0.66),
            stalk(x + u * 1.36 - 0.4, y - 2.14),
            stalk(x + u * 0.28 - 0.2, y - 1.14),
          ]);
        add("#ffd546", seed(-1));
        add("#ff9e23", seed(1));
      }
    }
    result.stage = layers.length;
    add("#531323", move(body + detail, 0.55, 1.07));
    add("#531323", move(body + detail, -0.26, -0.23));
    add("#531323", move(body + detail, 0.34, -0.32));
    bevel("#c9511e", ink, "#ffffff", body);
    add("#ffca68", "M-1 12L16 4V16H-1Z", body);
    bevel("#c04018", accent, "#ffcf81", detail);
    add("#fe6723", "M4 16L16 9V16ZM13 3H16V10H10Z", detail);
    return result;
  }
  if (edition === "patrick") {
    const clovers: Record<Mark, Motif> = {
      player: [12.28, 3.81, 3.26],
      gameday: [10.48, 13.2, 2.96],
      sharpening: [8, 7.19, 2.18],
      dashboard: [14.49, 0.97, 2.47],
      auth: [1.64, 2.14, 2.09],
      launcher: [14.96, 5.49, 2.22],
    };
    function shamrock(x: number, y: number, r: number) {
      // A trio of hand-folded hearts and a curved stalk.
      const stem = "M.02 -.09Q.14 .64 -.55 1.07L-.35 1.24Q.4 .85 .16 -.13Z";
      add("#003225", move(stem, x, y, r * 1.12));
      add("#83ef49", move(stem, x, y, r * 0.93));
      for (let i = -1; i <= 1; i++) {
        const a = i * 1.78 + 0.21,
          c = Math.cos(a),
          s = Math.sin(a);
        const point = (u: number, v: number, scale: number) =>
          `${round(x + scale * (u * c - v * s))} ${round(y + scale * (u * s + v * c))}`;
        function leaf(scale: number, half: boolean) {
          const p = (a: number, b: number) => point(a, b, scale);
          const first = `M${p(0, 0.02)}C${p(-0.26, -0.29)} ${p(-0.79, -0.48)} ${p(-0.57, -0.9)}C${p(-0.42, -1.16)} ${p(-0.17, -1.12)} ${p(0, -0.89)}`;
          return half
            ? `${first}Z`
            : first +
                `C${p(0.17, -1.12)} ${p(0.42, -1.16)} ${p(0.57, -0.9)}C${p(0.79, -0.48)} ${p(0.26, -0.29)} ${p(0, 0.02)}Z`;
        }
        add("#003225", leaf(r * 1.11, false));
        add("#07a746", leaf(r, false));
        add("#a4f440", leaf(r, true));
      }
    }
    // A pot of gold spills over the edge of the icon.
    add("#006860", "M-8 -8H24V13H-8Z");
    add("#158989", "M-8 2Q6 -6 24 -3V13H-8Z");
    add("#2eaff0", "M-8 3Q8 -1 24 1V11H-8Z");
    for (const [i, color] of [
      "#ff4140",
      "#ff8927",
      "#ffe852",
      "#94e542",
      "#087c7e",
      "#01554c",
    ].entries())
      add(color, disc(6.91, 12.02, round(14.52 - i * 1.13)));
    add(
      "#b7eda8",
      "M-8 1.34Q-4 -.12 -2.93 1Q-1.97 -.65 -.6 1.38Q.71 1.19 1.4 2.93H-8Z M13.41 6.43Q14.6 4.03 17 4.73Q18.4 2.88 20.61 4Q22 3.37 24 5.81V8Z",
    );
    add("#29b94f", "M-8 7Q7 3 24 14V24H-8Z");
    add("#138948", "M-8 16Q11 7 24 6V24H-8Z");
    add("#005337", "M-8 10Q12 8 24 16V24H-8Z");
    add("#038248", "M-8 20Q12 13 24 13V24H-8Z");
    for (const [x, y, r] of [
      [-2.72, 17, 2.12],
      [18.83, 14.27, 1.63],
      [15.82, 16.8, 1.34],
      [3.92, 17.67, 1.62],
      [9.46, 18.02, 2.02],
      [12.87, 17.83, 1.46],
      [0.01, 16.47, 1.33],
      [6.37, 17.81, 1.32],
      [18.27, 17.87, 2.01],
    ] as const) {
      add("#8e5716", disc(x, y, r));
      add("#ffde54", disc(x, round(y - 0.22), r));
      add("#ffac23", disc(x, round(y - 0.22), round(r * 0.74)));
      add(
        "#ffeb84",
        disc(round(x - r * 0.18), round(y - r * 0.36), round(r * 0.49)),
      );
    }
    add("#0d2323", "M-8 17.26Q9 16.79 24 17.26V24H-8Z");
    add("#336342", "M-8 17.53Q6 17.08 24 17.53V18.36Q6 18.79 -8 18.36Z");
    add("#f5d535", "M-8 17.29Q7 17 24 17.29V17.63Q7 17.37 -8 17.63Z");
    result.stage = layers.length;
    add("#003321", move(body + detail, 0.27, 1.12));
    add("#003321", move(body + detail, -0.4, -0.24));
    add("#003321", move(body + detail, 0.4, -0.24));
    bevel("#0a743d", ink, "#faffc3", body);
    add("#35d25e", "M-1 10.33Q10 9.71 16 3V16H0Z", body);
    bevel("#b47c25", accent, "#ffef9f", detail);
    add("#fff8bd", "M0 8H8L1 16H-3ZM11 0H16L7 8H3Z", detail);
    shamrock(...clovers[app]);
    add(
      "#fff9d5",
      shine(0.33, 13.71, 0.98) +
        shine(16.91, 5.39, 0.62) +
        shine(5.08, -0.95, 0.81),
    );
    return result;
  }
  if (edition === "holidays") {
    add("#06634d", "M-8 -8H24V11Q14 3 -8 7Z");
    add("#054b40", "M-8 -7L24 -8V-3Q2 -5 -8 5Z");
    for (const [x, y, r] of [
      [-0.74, 2.16, 0.24],
      [1.7, -1.72, 0.35],
      [8.48, -2.22, 0.27],
      [14.1, -1.38, 0.41],
      [15.55, 5.3, 0.3],
      [17.32, 2.12, 0.16],
      [11.03, 6.84, 0.23],
      [0.46, 7.63, 0.24],
      [6.46, 1.5, 0.19],
      [3.2, 4.02, 0.24],
      [9.76, 8.42, 0.29],
    ] as const)
      add("#afede2", disc(x, y, r));
    for (const [x, y, h] of [
      [-4, 17.1, 15.7],
      [-1.46, 16.8, 13.71],
      [0.77, 16.36, 8.14],
      [5, 17.86, 6.57],
      [8.66, 18, 5.73],
      [12.9, 18, 7.2],
      [15.57, 17.42, 10.2],
      [17.87, 17.52, 14.12],
      [19.19, 17.76, 10.81],
    ] as const) {
      add("#042f30", pine(x, y, h));
      add("#13755c", pine(x, y - 0.48, h * 0.92));
    }
    add("#91cdc3", "M-8 16Q10 18.18 24 14V24H-8Z");
    add("#f5f9ed", "M-8 15Q5 14.9 24 20V24H-8Z");
    result.stage = layers.length;
    add("#093731", move(body + detail, 0.22, 0.85));
    bevel("#ab1738", accent, "#ff8681", body);
    add("#e02845", "M-1 11Q9 10 16 4V16H-1Z", body);
    bevel("#8c2336", ink, "#ffffff", detail);
    const stripes = Array.from(
      { length: 11 },
      (_, i) => `M${3 * i} 0h1.42l-10.43 16h-1.42Z`,
    ).join("");
    add("#ef2343", stripes, detail);
    const snowcap: Record<Mark, string> = {
      player:
        "M1.08 3.6Q.9 2.81 1.78 2.35L3.13 1.12Q3.91 .47 4.92 .71C5.63 -.1 6.87 .08 7.32 .72C8.46 .29 9.48 1.91 8.21 2.72L7.21 3.79Q6.5 4.74 5.12 4.03Q3.71 4.76 2.99 4.03Q1.31 4.62 1.08 3.6Z",
      gameday:
        "M1.78 2.49Q2.33 .81 4.24 1.3Q5.58 .38 6.64 1.12Q8.5 .66 9.65 3.31Q10.13 4.51 8.44 4.55Q7.74 4.48 7.31 3.62Q6.28 4.36 5.57 3.42Q4.53 4.12 3.9 3.54Q1.46 4.31 1.78 2.49Z",
      sharpening:
        "M1.15 5.46Q1.02 3.97 2.68 2.93Q3.93 .52 6.32 .27Q8.03 -1.28 10.05 .06Q11.92 -.27 13.56 2.64C15.66 3.34 15.12 6.62 13.57 5.22Q12.8 5.88 12.18 4.44Q11.45 4.28 11 3.04Q10 3.77 9.26 2.72Q8.14 3.6 7.2 2.87Q6.28 3.38 5.65 3.09Q5.4 4.35 4.26 4.24Q4.52 5.62 3.06 5.5Q1.97 6.75 1.15 5.46Z",
      dashboard:
        "M.77 4.6Q.38 2.6 2.43 2.01Q2.37 .57 3.96 .97Q5.12 -.43 6.53 .37Q8.41 -.21 8.39 1.43Q8.7 3.48 7.12 2.81Q6.3 3.5 5.53 2.66Q4.4 3.72 3.91 3.5Q3.26 4.68 2.61 4.3Q1.65 6.29 .77 4.6Z",
      launcher:
        "M1.29 4.01Q1.53 2.52 3.7 1.48Q4.44 -.63 7.08 .31Q8.29 -.61 10.43 .37C12.01 -.81 15.86 .33 15.26 1.79Q15.18 3.1 13.36 2.64Q12.86 3.66 11.65 2.57Q10.29 3.66 9.4 2.54Q8.31 3.3 7.37 2.48Q5.67 3.34 5.1 2.93Q4.55 4.07 3.6 4Q2.11 5.84 1.29 4.01Z",
      auth: "M1.24 7.44Q1.44 5.53 4.73 6.57Q6.5 5.5 8.12 6.57Q9.69 5.63 11.02 6.69Q14.5 5.35 14.79 7.52Q15.32 9.08 13.11 8.61Q11.62 9.51 10.48 8.32Q8.51 9.04 7.72 8.26Q6.32 8.93 5.18 8.31Q4.28 9.69 2.98 8.47Q1.06 9.3 1.24 7.44Z",
    };
    add("#91d2c6", move(snowcap[app], 0, 0.39));
    add(ink, snowcap[app]);
    if (skate) {
      add(
        ink,
        "M0 7.42Q4.06 7.95 4.05 12H0ZM10.91 11.67Q11.52 8.15 14.08 7.41H15V12Z",
        body,
      );
      add(ink, star(5.94, 8.33, 1.64, 8, 0.43));
    }
    const spark: Record<Mark, Motif> = {
      player: [12.36, 3.73, 2.19],
      gameday: [10.7, 12.7, 2],
      sharpening: [8, 7.28, 1.92],
      dashboard: [15.28, 1.73, 1.83],
      launcher: [14.44, 5.56, 1.63],
      auth: [14.8, 1.47, 1.66],
    };
    const [x, y, r] = spark[app];
    add("#ffd653", shine(x, y, r));
    add(
      ink,
      shine(round(x + 2.02), round(y - 1.63), 0.78) + shine(-0.78, 1.28, 0.92),
    );
    return result;
  }
  if (edition === "kraken") {
    // A crest breaks over the mark, with a tentacle curling back through it.
    add("#002b40", "M-8 13Q4 16 11 6Q17 -2 24 3V24H-8Z");
    add("#004559", "M-8 12C4 21 12 4 24 6V24H-8Z");
    add("#001628", "M-8 18C6 20 15 6 24 12V24H-8Z");
    add(
      "#355464",
      "M-8 16C4 17 17 15 16 5C16.33 .29 11.64 .27 11.68 3.14Q11.64 4.95 13.48 4.55C10.18 7 8.17 1.72 12.02 -.15C16.35 -2.3 20.02 1.42 19.12 7C17.74 14.59 10.65 18.91 -8 24Z",
    );
    add(
      "#68a2b9",
      "M-7 17Q14 15 15.98 6.9Q17.41 .27 12.59 1.47C15.12 -.28 18.84 1.24 17.94 6.8Q16.27 16.92 -7 20Z",
    );
    add(
      ink,
      disc(15.76, 10.25, 0.58) +
        disc(16.81, 8.11, 0.49) +
        disc(17.14, 6.17, 0.42) +
        disc(17.18, 4.61, 0.33) +
        disc(16.84, 3.43, 0.28) +
        disc(16.27, 2.5, 0.22) +
        disc(15.6, 1.92, 0.18),
    );
    result.stage = layers.length;
    add(background, move(body + detail, 0.47, 0.8));
    bevel("#355464", ink, "#defbfb", body);
    add("#68a2b9", "M-1 5Q7 10 13 2Q14 4 18 4V18H-1Z", body);
    add("#355464", "M-2 8Q8 12 17 5L17 17H-2Z", body);
    add("#001628", "M-1 10Q6 11 17 6L17 17H-1Z", body);
    add("#e9072b", "M-1 10.46Q6 11.39 17 6.51L17 17H-1Z", body);
    bevel("#355464", ink, "#defbfb", detail);
    add("#68a2b9", "M-2 12L11 17H-2ZM9 0H16V10Z", detail);
    return result;
  }
  if (edition === "cup") {
    // At the final horn a silver bowl, neck and five rings catch the spotlights.
    add("#1a375b", "M-8 -5L8 4L24 -5V23H-8Z");
    add("#215584", "M-8 -8L18 16L22 24H-8ZM24 -8L-2 16L-6 24H24Z");
    add("#337fb1", "M-1 -4L9 13L17 -4L13 14H3Z");
    add("#3da3d6", "M-8 7Q8 13 24 7V13H-8Z");
    add("#0d2948", "M-8 7.37Q8 14 24 7.37V22H-8Z");
    for (let i = -7; i <= 7; i++) {
      const x = i * 1.64;
      add(
        i % 3 ? "#85c7fb" : "#f9fbfa",
        disc(round(8 + x), round(11.65 - x * x * 0.015), i % 3 ? 0.214 : 0.28),
      );
    }
    add("#10223f", "M-8 11Q7 18.2 24 11V24H-8Z");
    add("#3b6387", "M-8 11Q7 18.1 24 11V11.34Q7 18.55 -8 11.34Z");
    add("#edb554", "M-8 15Q8 18 24 15V19H-8Z");
    add("#0a192b", "M-8 15.68Q8 18.76 24 15.68V24H-8Z");
    add(
      "#febf44",
      "M-.83 -1L.6 -.2L.11 .5L-1.27 -.36ZM14.92 3.42L16.31 2.67L16.87 3.29L15.44 4.2ZM.47 6.62L1.37 6.23L1.79 7.7L.93 7.98Z",
    );
    add(
      "#fffbdf",
      "M1.1 3.53L2.25 4.45L1.78 4.98L.65 4.02ZM17.45 6.36L17.94 7.77L17.22 8.04L16.82 6.68ZM13.26 -2.12L14 -2.29L14.35 -1.1L13.61 -.84Z",
    );
    const start = layers.length;
    const bowl =
      "M2.22 -1.58Q2.62 1.56 6.36 2.32V2.69H9.64V2.32Q13.38 1.56 13.78 -1.58Z";
    const neck =
      "M5.83 2.27H10.17L10.61 4.15Q11.47 4.93 13.45 5.68L13.5 6.17H2.5L2.55 5.68Q4.53 4.93 5.39 4.15Z";
    const base = "M2.4 6.35H13.6L14.13 17.12H1.87Z";
    const form = bowl + neck + base;
    add("#0c1928", move(form, 0.48, 0.52));
    add("#8eaac2", form);
    add(
      "#e0f4fc",
      "M3.9 -2.7L4.52 1.55L6.4 2.29L5.82 4.67L3 6.16L2.78 17.7H11.82L11.7 6.15L9.3 4.66L9 2.46L10 1.46L10.5 -2Z",
      form,
    );
    add(
      "#48617a",
      "M4.75 -2L6.3 4L5.22 5.05L4.62 5.93L4.34 18H5.53L5.74 5.8L7.12 4.69L7.26 -2Z M10.9 -2.52L9.86 1.98L10.44 4.48L12.62 6.37L13 18H14.26L14 6L10.98 4.17L11.69 1.92L13.01 -2Z",
      form,
    );
    add(
      ink,
      "M7 -3H8.91L8.17 1.74L8.57 5.2L9.3 6.12L9.96 18.25H6.22L7 6.15L7.4 3Z",
      form,
    );
    add(
      "#536d84",
      "M2.21 -1.62Q8 .13 13.79 -1.62L13.58 -.86Q8 .52 2.42 -.86Z M4.22 1.45Q8 2 11.78 1.45L9.58 2.37H6.42Z",
    );
    add(
      "#ecf8fe",
      "M2.01 -1.86Q8 -2.75 13.99 -1.86L13.97 -1.38Q8 -.44 2.03 -1.38Z",
    );
    add("#67869d", "M2.85 -1.68Q8 -2.22 13.15 -1.68Q8 -1.06 2.85 -1.68Z");
    add(
      "#4f657c",
      "M5.44 2.66H10.56V2.98H5.44Z M5.23 3.72H10.77V4.08H5.23Z M4.1 4.98H11.9V5.28H4.1Z",
    );
    add(
      "#ffffff",
      "M5.44 2.24H10.56V2.66H5.44Z M5.23 3.43H10.77V3.76H5.23Z M4.1 4.7H11.9V5H4.1Z",
    );
    for (let i = 0; i < 6; i++) {
      const x = round(2.35 - 0.1 * i),
        y = round(6.14 + 2.13 * i),
        w = round(16 - 2 * x);
      add(
        "#1c354b",
        `M${x} ${y}q${w / 2} .54 ${w} 0v.56q${-w / 2} .54 ${-w} 0Z`,
      );
      if (i < 5) {
        const etch = `M${x + 0.15} ${round(y + 0.97)}h1.08v.21h-1.08Zm0 .42h1.08v.17h-1.08Z`;
        add("#71899a", etch + move(etch, w - 1.38, 0));
      }
      add(
        "#ffffff",
        `M${x} ${y}q${w / 2} .46 ${w} 0v.21q${-w / 2} .5 ${-w} 0Z`,
      );
    }
    add("#0b1526", "M1.67 17.36H14.33L14.81 18.15Q8 18.56 1.19 18.15Z");
    add("#90aebd", "M1.7 17.38H14.3V17.62Q8 18 1.7 17.62Z");

    add(
      "#ffffff",
      shine(2.3, -0.62, 1.47) +
        shine(12.77, 4.83, 1.78) +
        shine(13.84, 12.08, 1.21),
    );
    for (const layer of layers.slice(start)) {
      layer.d = move(layer.d, 5.59, -0.39, 0.85);
      if (layer.clip) layer.clip = move(layer.clip, 5.59, -0.39, 0.85);
    }

    result.stage = layers.length;
    const metal = move(body, -1.34, 4.62, 0.78);
    const gold = move(detail, -1.34, 4.62, 0.78);
    for (const [a, b] of [
      [-0.42, -0.4],
      [0.42, -0.4],
      [-0.42, 0.68],
      [0.42, 0.68],
      [0, 1],
    ] as const)
      add("#081729", move(metal + gold, a, b));
    bevel("#706039", "#ffd365", "#fff5cc", metal);
    add("#f0a02d", "M-4 15Q8 13 16 7V20H-4Z", metal);
    bevel("#427693", "#effeff", "#ffffff", gold);
    add("#86dfff", "M-1 17L13 13V20H-1Z", gold);
    add("#fffde3", shine(-0.43, 6.26, 1.46));
    return result;
  }
  if (edition === "winter-classic") {
    add("#277aa7", "M-8 2Q12 -2 24 .9V24H-8Z");
    add("#6cbdd3", "M-8 3.4Q8 1.4 24 2V18H-8Z");
    add("#fee4a4", disc(12.56, 1.72, 2.93));
    add(
      "#226383",
      "M-8 7L1 1L4 5L7.7 1.7L10.43 4L12.85 2L16.4 5L24 .35V13H-8Z",
    );
    add(
      "#eef7ec",
      "M-8 7L1 1L4 5L.74 3.04L.93 4.17L-.99 3.59L-4 7Z M4 5L7.7 1.7L10.43 4L7.5 3.02L7.96 3.82L6.51 3.47Z M10.43 4L12.85 2L16.4 5L12.76 3.53L13.21 4.17Z",
    );
    add("#0f435d", "M-8 4L0 8L4 4L10 7L16.72 .65L24 6V13.48H-8Z");
    add(
      "#85b7c5",
      "M10 7L16.72 .65L15.54 4.49L16.36 5.89L13.36 6.04L13.79 4.85Z",
    );
    add(
      "#ffffff",
      "M13.4 3.82L16.72 .65L20 3.05L17.04 2.14L16.87 3.55L16.26 2.46L14.61 4.57L14.97 3.21Z",
    );
    for (const [x, y, h] of [
      [-4, 12, 9],
      [-2, 12, 11],
      [-0.4, 12, 6.1],
      [1.4, 12, 4.3],
      [3.2, 12, 5.6],
      [5, 12, 3.9],
      [8, 12, 3],
      [10, 12, 4.56],
      [12.7, 12, 3.4],
      [14.3, 12, 5],
      [16.5, 12, 6.55],
      [18.31, 12, 11],
      [20, 12, 8],
    ] as const)
      add("#0a334a", pine(x, y, h));
    add("#eef6ed", "M-8 10.2Q8 12 24 10V24H-8Z");
    add("#7ec3d9", "M-8 10.86Q7 12.54 24 10.8V24H-8Z");
    add("#ade3e9", "M-8 11.54Q6 13.14 24 11.6V24H-8Z");
    add(
      "#f8ffff",
      "M-8 13.93L10.93 14.98L-8 14.86ZM-8 24L24 14V24Z M17 13.9H24V13.4Z",
    );
    result.stage = layers.length;
    add("#5092ae", move(body + detail, 0.08, 1.24));
    add("#0a334a", move(body + detail, 0, 0.73));
    add("#0a334a", move(body + detail, 0.42, 0.13));
    add("#0a334a", move(body + detail, -0.33, -0.09));
    add("#0a334a", move(body + detail, 0.08, -0.45));
    add(ink, body);
    add(accent, "M0 8L16 3V16H0Z", body);
    add("#f34833", detail);
    add("#e24339", "M-8 17.41L15.23 15.76L-8 17.95Z");
    return result;
  }
  if (edition === "all-star") {
    const starPosition: Record<Mark, Motif> = {
      player: [12.45, 3.83, 3.96],
      gameday: [10.68, 13.16, 3.6],
      sharpening: [8, 7.23, 2.46],
      dashboard: [14.98, 1.54, 2.77],
      launcher: [14.7, 5.72, 2.6],
      auth: [8, 3.1, 3.22],
    };
    const [x, y, r] = starPosition[app];
    function marquee(x: number, y: number, r: number) {
      add("#080f21", star(x, y + r * 0.08, r * 1.25, 5, 0.51));
      add("#cf4827", star(x, y + r * 0.1, r));
      add(ink, star(x, y, r));
      for (let i = 0; i < 5; i++) {
        const a = i * Math.PI * 0.4,
          b = a + Math.PI * 0.2;
        add(
          i > 1 ? "#fff9bf" : "#ff941c",
          polygon(x, y, r, [
            [0, 0],
            [Math.sin(a), -Math.cos(a)],
            [Math.sin(b) * 0.45, -Math.cos(b) * 0.45],
          ]),
        );
      }
    }
    function outline() {
      for (const [x, y] of [
        [0.43, 0.99],
        [-0.51, 0.5],
        [0.45, -0.45],
        [-0.4, -0.4],
        [0.61, 0.32],
      ] as const)
        add("#080e22", move(body + detail, x, y));
    }
    // Arc of lights over centre ice
    add("#082556", "M-8 -1Q8 -6 24 -1V10H-8Z");
    add("#054681", "M-8 -1Q8 -6 24 -1V.3Q8 -4 -8 .3Z");
    add("#155189", "M-.33 -1.32L13.9 11H1.44ZM16.33 -1.32L2.1 11H14.56Z");
    add("#1e6ea5", "M-.33 -1.32L6 11H-.62ZM16.33 -1.32L10 11H16.62Z");
    add("#2b75a9", "M8 5.9L13.62 11H2.38Z");
    for (let i = -7; i <= 7; i++) {
      const x = i * 1.62;
      add("#dcfcff", disc(round(8 + x), round(-2.18 + 0.015 * x * x), 0.42));
    }
    add("#5cdcfe", shine(-0.12, -1.15, 1.48) + shine(16.12, -1.15, 1.48));
    add("#0a1c40", "M-8 6Q8 4 24 6V12H-8Z");
    add("#ce285d", "M-8 7Q8 4.9 24 7V7.48Q8 5.53 -8 7.48Z");
    add("#487aad", "M-8 9.33Q8 7.77 24 9.33V24H-8Z");
    add("#9cd9f2", "M-8 10.24Q8 8.48 24 10.24V24H-8Z");
    add("#5798da", "M-8 11.5Q8 9.63 24 11.5V24H-8Z");
    add("#154d98", "M-8 14Q8 19.88 24 14V24H-8Z");
    add("#2e73c8", "M-8 24L7.76 9.87H8.24L24 24H21L8 10.4L-5 24Z");
    add("#b7265c", "M7.78 10H8.22L8.98 24H7.02Z");
    add("#638cda", "M-8 14.45Q8 20.43 24 14.45V14.65Q8 20.79 -8 14.65Z");
    result.stage = layers.length;
    add("#07357e", move(body + detail, 0.05, 1.35));
    outline();
    bevel("#df541b", ink, "#fffacd", body);
    add("#ff951f", "M-1 10Q8 9 16 3V16H-1Z", body);
    bevel("#2560ac", "#ebfaff", "#ffffff", detail);
    add(accent, "M2 17L16 6V17Z", detail);
    marquee(x, y, r);
    return result;
  }
  if (edition === "pride") {
    const colors = [
      "#ff3866",
      "#ff8a27",
      "#ffe237",
      "#24ed9d",
      "#338bff",
      "#ba77ff",
    ];
    const shade = [
      "#b21150",
      "#e94a39",
      "#f78328",
      "#008e89",
      "#085acf",
      "#6f26bc",
    ];
    // One side of the ribbon slips behind the mark. The near side flares towards the viewer.
    function orbit(offset: number, front: boolean) {
      const at = (k: number) => {
        const r = 10.33 - k * 0.555;
        const warp = (front ? 7.52 : -5.41) - (front ? 0.72 : -0.51) * k;
        const x = round(8 - r),
          y = round(8 + r * 0.63),
          z = round(8 + r),
          w = round(8 - r * 0.63);
        const bottom = round(y + warp),
          top = round(w + warp);
        return { x, y, z, w, bottom, top };
      };
      const a = at(offset),
        b = at(offset + 1.05);
      return `M${a.x} ${a.y}C${a.x} ${a.bottom} ${a.z} ${a.top} ${a.z} ${a.w}L${b.z} ${b.w}C${b.z} ${b.top} ${b.x} ${b.bottom} ${b.x} ${b.y}Z`;
    }
    for (const [i, color] of shade.entries()) add(color, orbit(i, false));
    result.stage = layers.length;
    bevel("#6050c9", "#ebf8ff", ink);
    add("#fffaff", "M-3 -2H10L-2 14Z", body);
    add("#80defc", "M17 .7V17H3Z", detail);
    add("#ff9fcd", "M15 10L8 17H3L15 5Z", detail);
    for (const [i, color] of colors.entries()) add(color, orbit(i, true));
    add(
      "#ffffff",
      shine(13.51, 5.32, 2.18) +
        shine(0.01, 13.9, 1.11) +
        shine(0.62, 0.94, 0.72),
    );
    add("#ff91d7", shine(11.57, 3.12, 0.91) + shine(15.35, 13.84, 1.15));
    add("#62e5ff", shine(9.26, 0.34, 0.74) + shine(0.66, 8.62, 0.68));
    return result;
  }
  if (edition === "fourth" || edition === "canada") {
    const emblem: Record<Mark, Motif> = {
      player: [4.16, 8.42, 4.34],
      gameday: [5.3, 4.74, 4.46],
      sharpening: [8, 7.23, 3.76],
      dashboard: [6.5, 6, 2.44],
      launcher: [7.75, 8, 2.95],
      auth: [8, 2.42, 2.17],
    };
    const [x, y, size] = emblem[app];
    const canada = edition === "canada";
    function colours(
      edge: string,
      tone: string,
      tint: string,
      detailHue: string,
    ) {
      result.stage = layers.length;
      add(edge, move(body + detail, 0.36, 0.95));
      add(edge, move(body + detail, 0.31, -0.21));
      add(edge, move(body + detail, -0.32, -0.19));
      bevel(tone, ink, "#ffffff", body);
      add(tint, "M-1 11Q7 10 16 4V16H-1Z", body);
      bevel(tone, detailHue, "#fff3df", detail);
    }
    function cutout(color: string) {
      add(
        app === "sharpening" ? ink : color,
        canada ? maple(x, y, size) : star(x, y, size * 0.55),
      );
    }
    function stripes(color: string) {
      if (flag) {
        add(
          color,
          canada
            ? "M10.64 2h.73l-5 9h-.73ZM12.41 2h.73l-5 9h-.73Z"
            : "M7 3H16V5.98H7ZM7 8H16V11H7Z",
          detail,
        );
      } else if (app === "auth") {
        add(color, "M2 4H6V4.68H2ZM10 4H14V4.68H10Z", detail);
      } else {
        add(
          color,
          canada
            ? "M6 10h.74l-6 7H0ZM7.65 10h.74l-6 7h-.74Z"
            : "M-1 10L6 10L0 17H-2Z M7.23 10H9.4L3.4 17H1.23Z",
          detail,
        );
      }
    }
    if (canada) {
      // Sunrise on a glacial lake. The far shore dissolves into paper-cut pines.
      add("#eb3f36", "M-8 3Q12 -6 24 .4V14H-8Z");
      add("#fa7652", "M-8 4Q8 -.87 24 1.63V14H-8Z");
      add("#ffa273", "M-8 5Q7 1 24 3V14H-8Z");
      add("#ffc483", disc(11.9, 2.42, 3.98));
      add("#ffe2a2", disc(11.9, 2.42, 3.38));
      add("#cf252e", "M-8 7L.4 1L4.88 4.45L10.82 0L17.88 6L24 4V12H-8Z");
      add(
        "#8e1630",
        "M10.82 0L18.1 6L13 8L11.08 3.31L9.44 4.41Z M.4 1L7.1 6.2L2.72 8Z",
      );
      add(
        "#fff3da",
        "M.4 1L4.88 4.45L.81 2.69L.65 3.44L-.26 2.89L-2.84 3.98Z M6 3.57L10.82 -.1L15.4 3.88L11.06 1.73L11.56 3.59L10.33 2.74L9.05 3.75L9.09 2.54Z",
      );
      add("#841731", "M-8 4L1 8L5 6L10 8L17.45 1.86L24 5V12H-8Z");
      add(
        "#ef5041",
        "M9 8L17.45 1.86L16.74 3.31L14.61 4.85L15.07 5.48L11.43 7.74Z",
      );
      add(
        "#fff8df",
        "M13.44 5.19L17.45 1.86L20.83 3.42L17.74 2.98L17.29 4.2L16.45 3.78Z",
      );
      for (const [x, h] of [
        [-4, 9],
        [-2.54, 10.86],
        [-1.34, 7.56],
        [0.23, 5.2],
        [1.5, 5.82],
        [3.58, 3.92],
        [13.14, 2.98],
        [14.53, 4.35],
        [16.78, 5.98],
        [18.64, 11.26],
        [20, 9.1],
      ] as const)
        add("#540e27", pine(x, 11, h));
      add("#e02e35", "M-8 10H24V24H-8Z");
      add(
        "#912032",
        "M-8 10.22L14.6 11L-8 11.6Z M24 10L8 11.3L22 11.69Z M-8 12L24 16V24H-8Z",
      );
      add("#661128", "M-8 18L24 14V24H-8Z");
      add(
        "#fa7051",
        "M12 12L24 12.36L11 12.83Z M7 16.58L18 15.88L12 16.6Z M7.22 18L17 17L12 18.02Z",
      );
      add(
        "#ffcd80",
        "M8 11L16 11.46L10 11.7Z M7 15.68L16 15.66L11 16.04Z M7.23 17.17H14L11 17.48Z",
      );
      colours("#590d28", "#e65644", "#ffe2b7", ink);
      cutout("#cd1229");
      stripes("#be1030");
    } else {
      // Across a moonlit harbor, a single golden shell opens over the city.
      add("#182354", "M-8 -8H24V24H-8Z");
      add("#234183", "M-8 4Q4 -1 24 -.74V13H-8Z");
      add("#445594", "M-8 7Q6 2 24 2.34V13H-8Z");
      add("#b95568", "M-8 9Q8 4 24 4.9V13H-8Z");
      add("#ec6758", "M-8 10Q10 6 24 6.46V13H-8Z");
      const [cx, cy, diameter] =
        app === "launcher" || app === "auth"
          ? [0.42, 1.1, 0.78]
          : app === "sharpening" || app === "dashboard"
            ? [13.94, 1.29, 0.8]
            : [11.95, 2.34, 1];
      for (let i = 0; i < 16; i++) {
        const a = (i * Math.PI) / 8;
        const point = (r: number, b: number): Point => [
          r * Math.sin(a) + b * Math.cos(a),
          r * Math.cos(a) - b * Math.sin(a),
        ];
        const r = i % 2 ? 3.42 : 4.63;
        add(
          i % 2 ? "#ff8060" : "#ffdd9e",
          polygon(cx, cy, diameter, [
            point(0.84, 0),
            point(r - 0.82, 0.15),
            point(r, 0.12),
            point(r + 0.35, 0),
            point(r - 0.57, -0.17),
          ]),
        );
      }
      add(
        "#fff4c9",
        shine(cx, cy, round(diameter * 1.36)) +
          star(7.77, -1.91, 0.58) +
          star(5.21, -1.5, 0.49) +
          star(16.79, -0.85, 0.45),
      );
      add(
        "#101630",
        "M-8 5H-4V7H-2.92V4.1H-1.9V3.3H-.86V6H.76V4.86H1.48V5.56H2.4V7.45H5V6.8H7V10H11V7.7H13.8V6.07H14.84V4.93H15.45V4.1H15.97L16.29 1.17L16.57 4.1H17.1V5.39H17.68V6.96H18.92V5H20V3H24V12H-8Z",
      );
      add(
        "#eab88e",
        "M15.59 4.84H15.87V6.48H15.59Z M16.15 4.84H16.43V6.48H16.15Z M16.71 4.84H16.99V6.48H16.71Z M-1.57 4H-1.31V5.6H-1.57Z M14.17 6.81H14.52V7.36H14.17Z M18.04 7.43H18.37V7.84H18.04Z",
      );
      add(background, "M-8 10.54H24V24H-8Z");
      add(
        "#2d559c",
        "M-8 11H24L-8 12.1Z M-8 16L24 12L16 14Z M-8 19L19 16L-8 20Z",
      );
      add(
        "#cd4557",
        "M6 11H19L10 11.81Z M11 12.48H22L13 12.97Z M10 14.3H20L12 14.65Z M4 17L17 16L11 16.94Z M8 18.08L15 17.64L14 18.05Z",
      );
      add(
        "#ffbd87",
        "M11 11.3H16L12 11.59Z M10 15.88L15 15.53L12 16.05Z M7 17.5L13.08 17.1L10 17.73Z",
      );
      colours("#0a132c", "#667eb7", "#c9e7fa", ink);
      cutout("#173060");
      stripes(accent);
    }
    return result;
  }
  if (edition === "halloween") {
    add("#391d35", "M-8 -8H24V9H-8Z");
    add("#6d2940", "M-8 9Q10 -12 24 5V12H-8Z");
    add("#a83f36", "M-8 6Q10 8 24 -3V13H-8Z");
    add("#e95828", "M-8 7Q10 10 24 .5V14H-8Z");
    add("#ff9c27", disc(12.66, 2.16, 4.31));
    add("#ffdd73", disc(12.66, 2.16, 3.87));
    add("#fff3ac", disc(12.8, 2.08, 3.63));
    add(
      "#fcad38",
      "M7 .46L13 .92L9 .97ZM16 -.5L19.4 -.1L13.1 0Z M14.2 3.6L18 3.77L11.3 3.84Z",
    );
    add("#341c32", "M-8 6L5 11L23 4V16H-8Z");
    for (const [x, y, h] of [
      [-2, 11, 12],
      [-0.45, 11, 7],
      [1.3, 13, 11],
      [16.9, 10, 8.46],
      [16.05, 9, 5.5],
      [18.4, 8, 14],
      [19.2, 9, 8.5],
    ] as const)
      add("#26192c", pine(x, y, h));
    add("#211928", "M-8 11H24V23H-8Z");
    add("#3a233c", "M-7 12H18L15.2 13H-8Z M-8 14.3H24L10 16H24V24H-8Z");
    add(
      "#ab4230",
      "M6 12H17L11.6 12.5Z M8 13H15L9.6 13.44Z M10 14.5L15 14L12 14.86Z M6 16.6H13L10 17Z M13 17.78L17 17L16 17.66Z M4 18.1H13L9 18.37Z",
    );
    add("#110f20", "M9 6Q14 2 24 4.7L24 11H8Z");
    add(
      "#110f20",
      "M10.3 1.75L12.3 -1L13.45 1.6L12.89 1.61L13.36 5H11.04L10.81 1.77Z",
    );
    add(
      "#110f20",
      "M13.02 2.74L14.48 .15L15.44 2.56L14.97 2.61L15.25 5.62L13.31 5.6L13.49 2.78Z",
    );
    add(
      "#ffb02e",
      "M11.32 2.23L11.66 1.98L11.81 2.99H11.4Z M12.14 2.18L12.52 1.92L12.58 2.94H12.23Z M14 2.9H14.52V3.64H14Z",
    );
    result.stage = layers.length;
    add("#130f22", move(body + detail, 0.06, 0.94));
    add("#130f22", move(body + detail, 0.02, -0.28));
    add("#130f22", move(body + detail, 0.36, -0.15));
    bevel("#a64324", "#ff8e2d", "#ffe291");
    add("#ffcf70", "M-1 1L17 -1L0 11H-3Z", body);
    return result;
  }
  const unsupported: never = edition;
  throw new Error(`No artwork for ${unsupported}`);
}
