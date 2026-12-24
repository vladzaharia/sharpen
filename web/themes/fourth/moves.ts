import type { Moves, Tools } from "../stage";

/* A burst is rings of short cut strokes, hollow in the middle. A steep stroke
   ends level and a flat one upright, and the whole lies on the cut. */

const f = (value: number) => Math.round(value * 100) / 100;
const PI2 = Math.PI * 2;

/** From, to, strokes, width inside and outside (all of the radius), colour of
 * three, and how far the ring is turned by a part of a stroke. */
type Ring = [number, number, number, number, number, number, number?];
const LARGE: Ring[] = [
  [0.3, 0.45, 56, 0.011, 0.02, 2],
  [0.5, 0.77, 56, 0.015, 0.031, 0, 0.5],
  [0.81, 0.89, 56, 0.027, 0.029, 1],
  [0.94, 0.98, 56, 0.026, 0.026, 1, 0.5],
];
const MIDDLE: Ring[] = [
  [0.34, 0.44, 28, 0.016, 0.024, 2],
  [0.5, 0.78, 28, 0.016, 0.044, 1],
  [0.5, 0.62, 28, 0.016, 0.028, 0, 0.5],
  [0.68, 0.9, 28, 0.022, 0.048, 0, 0.5],
  [0.84, 0.89, 28, 0.046, 0.046, 2],
  [0.96, 1, 28, 0.046, 0.046, 1, 0.5],
];
const SMALL: Ring[] = [
  [0.36, 0.52, 18, 0.03, 0.045, 1],
  [0.5, 0.78, 18, 0.03, 0.07, 0, 0.5],
  [0.62, 0.86, 18, 0.045, 0.075, 1],
  [0.92, 1, 18, 0.075, 0.075, 2, 0.5],
];
/** The last shell of a win, larger than the screen. */
const LAST: Ring[] = [
  [0.2, 0.32, 64, 0.008, 0.013, 1],
  [0.35, 0.56, 64, 0.011, 0.021, 0, 0.5],
  [0.6, 0.68, 64, 0.021, 0.024, 2],
  [0.72, 0.92, 64, 0.02, 0.03, 1, 0.5],
  [0.95, 1.02, 64, 0.036, 0.036, 0],
];

const NAVY = "#04205a";
const SKY = "#6aa5ff";
/** Red, white and blue on the night; on paper navy takes the white strokes. */
const FIRE = ["#ff4753", "#ffffff", SKY];
const DAY = ["#d3182f", NAVY, "#1c5bd4"];
const colours = () =>
  document.documentElement.dataset.wornScheme === "light" ? DAY : FIRE;

const pen = (points: number[][]) =>
  `M${points.map(([x = 0, y = 0]) => `${f(x)} ${f(y)}`).join("L")}z`;

function strokes(
  radius: number,
  tan: number,
  [from, to, count, inner, outer, , turn = 0]: Ring,
) {
  const corner = (angle: number, r: number, w: number) => {
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    const x = r * c - w * s;
    const y = r * s + w * c;
    const along = Math.abs(c) > Math.abs(s) ? (r * c - x) / c : (r * s - y) / s;
    return [x + along * c, y + along * s - tan * (x + along * c)];
  };
  return Array.from({ length: count }, (_, i) => {
    const a = ((i + turn) * PI2) / count + 0.012;
    const near = (inner * radius) / 2;
    const far = (outer * radius) / 2;
    return pen([
      corner(a, from * radius, -near),
      corner(a, to * radius, -far),
      corner(a, to * radius, far),
      corner(a, from * radius, near),
    ]);
  }).join("");
}

type At = { x: number; y: number };
const sheet = (k: Tools, inner: string) =>
  `<svg width="${k.width}" height="${k.height}" viewBox="0 0 ${k.width} ${k.height}">${inner}</svg>`;
const layer = (k: Tools, inside?: Element) =>
  k.part({ position: "absolute", inset: "0" }, inside);
const night = (k: Tools, inside?: Element) => {
  const piece = layer(k, inside);
  piece.style.background = NAVY;
  return piece;
};

/** A shell: one stroke with two short ones behind it, up along the cut's own
 * upright. */
function shell(
  k: Tools,
  o: At,
  inside: Element | undefined,
  delay: number,
  duration: number,
  c = FIRE,
) {
  const h = k.wide ? 120 : 78;
  const w = k.wide ? 11 : 7;
  const lean = k.tan;
  const bar = (a: number, b: number, fill: string, z: number) =>
    `<path fill="${fill}" d="${pen([
      [-a * lean - w * z, a],
      [-a * lean + w * z, a - w * z * 2 * lean],
      [-b * lean + w * z, b - w * z * 2 * lean],
      [-b * lean - w * z, b],
    ])}"/>`;
  const piece = layer(k, inside);
  k.draw(
    sheet(
      k,
      bar(0, h * 0.5, c[1] ?? "", 0.5) +
        bar(h * 0.62, h * 1.1, c[0] ?? "", 0.42) +
        bar(h * 1.24, h * 1.5, c[2] ?? "", 0.34),
    ),
    piece,
  );
  const far = k.height - o.y + 20;
  const at = (d: number) => `translate(${f(o.x - d * lean)}px,${f(o.y + d)}px)`;
  k.play(
    piece,
    [
      { transform: at(far), opacity: 1 },
      { opacity: 1, offset: 0.99 },
      { transform: at(0), opacity: 0 },
    ],
    { duration, delay, easing: "cubic-bezier(.2,.55,.5,1)" },
  );
}

/** It opens ring by ring from the inside: the strokes are cut for their full
 * size and grow into it. */
function open(
  k: Tools,
  o: At,
  radius: number,
  kind: Ring[],
  inside: Element | undefined,
  delay: number,
  duration: number,
  step: number,
  c = FIRE,
) {
  const box = layer(k, inside);
  for (const [i, ring] of kind.entries()) {
    const piece = layer(k, box);
    piece.style.transformOrigin = "0 0";
    k.draw(
      sheet(
        k,
        `<path fill="${c[ring[5]]}" d="${strokes(radius, k.tan, ring)}"/>`,
      ),
      piece,
    );
    const at = `translate(${f(o.x)}px,${f(o.y)}px)`;
    const time = delay + i * step;
    k.play(
      piece,
      [{ transform: `${at} scale(.04)` }, { transform: `${at} scale(1)` }],
      { duration, delay: time, easing: "cubic-bezier(.12,.78,.22,1)" },
    );
    k.play(piece, [{ opacity: 0 }, { opacity: 1 }], {
      duration: 1,
      delay: time,
      composite: "replace",
    });
  }
  return box;
}

/** The hollow grows. Its edge is made of strokes too: every second step stands
 * further out. */
function hollow(k: Tools, o: At, r: number, teeth: number) {
  const points: string[] = [];
  for (let i = 0; i < 40; i++)
    for (const [u, v] of [
      [0.02, 0],
      [0.46, 0],
      [0.54, 1],
      [0.98, 1],
    ] as const) {
      const a = ((i + u) * PI2) / 40;
      const d = Math.max(0.01, r * (1 + v * teeth));
      points.push(
        `${f(o.x + d * Math.cos(a))}px ${f(o.y + d * Math.sin(a) - k.tan * d * Math.cos(a))}px`,
      );
    }
  return `polygon(evenodd,-9px -9px,calc(100% + 9px) -9px,calc(100% + 9px) calc(100% + 9px),-9px calc(100% + 9px),-9px -9px,${points.join(",")},${points[0]},-9px -9px)`;
}
function empty(
  k: Tools,
  piece: Element,
  o: At,
  to: number,
  delay: number,
  duration: number,
  teeth = 0.16,
) {
  k.play(
    piece,
    Array.from({ length: 15 }, (_, i) => ({
      offset: i / 14,
      clipPath: hollow(k, o, to * (i / 14) ** 2, teeth),
    })),
    { duration, delay, easing: "linear" },
  );
}
const reach = (k: Tools, o: At) =>
  Math.hypot(Math.max(o.x, k.width - o.x), Math.max(o.y, k.height - o.y)) *
  1.12;

/** Big words on the cut, in one colour, with a rim of the night. */
function words(
  k: Tools,
  inside: Element,
  lines: string[],
  size: number,
  o: At,
  fill: string,
) {
  const piece = layer(k, inside);
  const top = o.y - ((lines.length - 1) * size * 0.84) / 2 + size * 0.34;
  const svg = k.draw(
    sheet(
      k,
      `<g transform="matrix(1 ${-k.tan} 0 1 0 ${f(k.tan * o.x)})" font-size="${f(size)}" font-weight="900" font-stretch="62%" text-anchor="middle" fill="${fill}" stroke="${NAVY}" stroke-width="${f(size * 0.09)}" stroke-linejoin="round" paint-order="stroke">${lines.map((_, i) => `<text x="${f(o.x)}" y="${f(top + i * size * 0.84)}"></text>`).join("")}</g>`,
    ),
    piece,
  );
  svg.style.fontFamily = "var(--heading)";
  svg.querySelectorAll("text").forEach((node, i) => {
    node.textContent = lines[i] ?? "";
  });
  return piece;
}

export const moves: Moves = {
  /* One shell climbs along the cut and the night opens from its line. The
     sentence stands there unlit; the shell opens behind it and the whole
     sentence is lit at once, as a goal lamp is. Then the hollow goes over the
     page. */
  on(k) {
    const o = { x: k.width / 2, y: k.height * 0.47 };
    const all = layer(k);
    const sky = night(k, all);
    const far = reach(k, o);
    const line = (y: number) => o.x + (o.y - y) * k.tan;
    const wedge = (top: number, a: number, b: number) =>
      `polygon(${f(line(top) - a)}px ${f(top)}px,${f(line(top) + a)}px ${f(top)}px,${f(line(k.height + 9) + b)}px ${k.height + 9}px,${f(line(k.height + 9) - b)}px ${k.height + 9}px)`;
    const side = k.width * 0.5 + k.height * k.tan + 20;
    k.play(
      sky,
      [
        { clipPath: wedge(k.height, 0, 0) },
        { clipPath: wedge(-9, 1, k.width * 0.16), offset: 0.62 },
        { clipPath: wedge(-9, side, side) },
      ],
      { duration: 450 },
    );
    shell(k, o, all, 0, 480);
    const radius = Math.min(
      far * 0.86,
      Math.max(k.width * 0.62, k.height * 0.56),
    );
    open(k, o, radius, LARGE, all, 560, 520, 46);
    const size = Math.min(k.width * 0.3, k.height * 0.2);
    const say = ["Light the", "lamp"];
    const dim = words(k, all, say, size, o, SKY);
    k.play(
      dim,
      [
        { transform: `translateY(${f(size * 0.4)}px)`, opacity: 0 },
        { transform: "none", opacity: 1 },
      ],
      { duration: 260, delay: 250, easing: k.settle },
    );
    const lit = words(k, all, say, size, o, "#fff");
    k.play(lit, [{ opacity: 0 }, { opacity: 1 }], { duration: 40, delay: 600 });
    empty(k, all, o, far, 1440, 540);
  },
  /* Strokes stand on the button like fuses and go up one after the other
     along the cut; the last one opens. Four on Grind, and none opens. */
  in(k) {
    const n = k.working ? 4 : 7;
    const c = colours();
    const { from } = k;
    const h = Math.min(36, from.height * 0.6);
    const step = (from.width * 1.5) / n;
    const up = k.wide ? 92 : 74;
    const at = (i: number, rise: number) =>
      `translate(${f(from.x + 8 + i * step + rise * k.tan)}px,${f(from.y - 5 - i * step * k.tan - rise)}px)`;
    for (let i = 0; i < n; i++) {
      const piece = k.part({ position: "absolute", left: "0", top: "0" });
      k.draw(
        `<svg width="7" height="${f(h)}" viewBox="0 ${f(-h)} 7 ${f(h)}" overflow="visible"><path fill="${c[[1, 0, 2][i % 3] ?? 0]}" d="${pen(
          [
            [0, 0],
            [7, -7 * k.tan],
            [7, -h],
            [0, -h + 7 * k.tan],
          ],
        )}"/></svg>`,
        piece,
      );
      k.play(
        piece,
        [
          { transform: `${at(i, 0)} scaleY(0)` },
          { transform: `${at(i, 0)} scaleY(1)`, offset: 0.3 },
          {
            transform: `${at(i, up * (0.6 + i * 0.09))} scaleY(1.1)`,
            offset: 0.76,
          },
          { transform: `${at(i, up * (0.7 + i * 0.09) + h)} scaleY(0)` },
        ],
        { duration: 480, delay: i * 38 },
      );
    }
    if (k.working) return;
    const o = {
      x: from.x + 8 + (n - 1) * step,
      y: from.y - 5 - (n - 1) * step * k.tan - up * 1.3,
    };
    const radius = k.wide ? 96 : 76;
    const burst = open(k, o, radius, SMALL, undefined, 470, 210, 14, c);
    empty(k, burst, o, radius * 1.05, 680, 210, 0);
  },
  /* One shell, one burst, once over the page. */
  goal(k) {
    const c = colours();
    const o = { x: k.width * (k.wide ? 0.44 : 0.52), y: k.height * 0.38 };
    const radius =
      (k.wide ? k.height * 0.62 : k.width * 0.82) * (k.working ? 0.7 : 1);
    shell(k, o, undefined, 0, 260, c);
    const burst = open(
      k,
      o,
      radius,
      k.working ? MIDDLE : LARGE,
      undefined,
      250,
      360,
      28,
      c,
    );
    empty(k, burst, o, radius * 1.04, 630, 440, 0);
  },
  /* The night comes down along the cut. Three shells, one after the other; the
     last is larger than the screen, and the page stands in its hollow with the
     score. */
  win(k) {
    const all = layer(k);
    const sky = night(k, all);
    const d = k.width * k.tan;
    const u = Math.min(k.width * 0.56, k.height * 0.5);
    const o = { x: k.width * 0.5, y: k.height * 0.45 };
    const far = reach(k, o);
    const fall = (y: number) =>
      `polygon(0 -9px,100% -9px,100% ${f(y - d)}px,0 ${f(y)}px)`;
    k.play(
      sky,
      [{ clipPath: fall(-9) }, { clipPath: fall(k.height + d + 9) }],
      {
        duration: 240,
      },
    );
    const first = [
      [{ x: k.width * 0.27, y: k.height * 0.29 }, u * 0.72, MIDDLE, 130, 770],
      [{ x: k.width * 0.74, y: k.height * 0.47 }, u, LARGE, 460, 820],
    ] as const;
    for (const [q, radius, kind, at, gone] of first) {
      shell(k, q, all, at, 220);
      const burst = open(k, q, radius, kind, all, at + 210, 340, 24);
      empty(k, burst, q, radius * 1.05, gone, 260, 0);
    }
    shell(k, o, all, 760, 250);
    open(k, o, far * 1.06, LAST, all, 1000, 440, 34);
    const score = k.final.match(/\d{1,2}\D+\d{1,2}/)?.[0];
    if (score) {
      const piece = words(
        k,
        all,
        [score],
        Math.min(k.width * 0.3, k.height * 0.22),
        o,
        "#fff",
      );
      k.play(piece, [{ opacity: 0 }, { opacity: 1 }], {
        duration: 40,
        delay: 1100,
      });
    }
    empty(k, all, o, far, 1290, 500);
  },
  /* A close row of strokes rides the front of the cut. */
  change(k) {
    const l = k.height * k.tan;
    const h = k.wide ? 9 : 7;
    const w = k.wide ? 62 : 38;
    const bar = (y: number, a: number, b: number) => {
      const x = l * (1 - y / k.height);
      const z = (h * l) / k.height;
      return pen([
        [x + a, y],
        [x + b, y],
        [x + b - z, y + h],
        [x + a - z, y + h],
      ]);
    };
    const out = ["", "", ""];
    const at = [1, 0, 1, 2];
    for (let i = 0, n = Math.ceil(k.height / (h * 2)); i < n; i++) {
      const y = i * h * 2;
      const long = i % 2;
      out[at[i % 4] ?? 0] +=
        bar(y, w * (long ? 0.34 : 0.1), w) +
        bar(y, w * (long ? 0.08 : -0.2), w * (long ? 0.24 : 0));
    }
    const strip = (a: number, b: number, fill: string) =>
      `<path fill="${fill}" d="${pen([
        [l + a, 0],
        [l + b, 0],
        [b, k.height],
        [a, k.height],
      ])}"/>`;
    const piece = k.part({ position: "absolute", left: "0", top: "0" });
    k.draw(
      `<svg width="${f(w * 2 + l)}" height="${k.height}">${strip(-w * 0.36, w * 1.1, NAVY)}${out.map((d, i) => `<path fill="${FIRE[i]}" d="${d}"/>`).join("")}${strip(w, w * 1.9, NAVY)}${strip(w, w * 1.12, SKY)}</svg>`,
      piece,
    );
    k.play(
      piece,
      [
        { transform: `translateX(${f(k.width + w)}px)` },
        { transform: `translateX(${f(-w * 2 - l)}px)` },
      ],
      { duration: 300, easing: "cubic-bezier(.35,.2,.3,1)" },
    );
  },
  pose: { on: 1250, goal: 600, win: 1260 },
};
