import type { Moves, Tools } from "../stage";

/* A burst is a few long trails out of a small heart, thicker towards their ends,
   no two of one reach, falling at the tips. It lies on the cut. */

const f = (value: number) => Math.round(value * 100) / 100;
const PI2 = Math.PI * 2;

/** Lengths are shares of the radius. `colours` picks from three: the short trails
 * between the long ones, the long ones and their tips. */
type Kind = {
  count: number;
  heart: number;
  reach: [number, number];
  width: number;
  short: [number, number];
  fall: number;
  colours: [number, number, number];
};
const LARGE: Kind = {
  count: 13,
  heart: 0.14,
  reach: [0.78, 1.02],
  width: 0.06,
  short: [0.44, 0.62],
  fall: 0.2,
  colours: [2, 1, 0],
};
/** A palm: fewer and heavier, and they come down further. */
const MIDDLE: Kind = {
  count: 9,
  heart: 0.09,
  reach: [0.82, 1],
  width: 0.11,
  short: [0.4, 0.52],
  fall: 0.36,
  colours: [0, 2, 1],
};
const SMALL: Kind = {
  count: 9,
  heart: 0.16,
  reach: [0.76, 1],
  width: 0.1,
  short: [0.42, 0.56],
  fall: 0.2,
  colours: [2, 1, 0],
};
/** The last shell of a win, larger than the screen. */
const LAST: Kind = {
  count: 14,
  heart: 0.12,
  reach: [0.72, 1.02],
  width: 0.052,
  short: [0.4, 0.58],
  fall: 0.14,
  colours: [2, 1, 0],
};

const NAVY = "#04205a";
const SKY = "#6aa5ff";
/** Red, white and blue on the night; on paper navy takes the white strokes. */
const FIRE = ["#ff4753", "#ffffff", SKY];
const DAY = ["#d3182f", NAVY, "#1c5bd4"];
/** The bare wood of a rocket's stick. */
const WOOD = "#c4d6f7";
const GREY = "#7f9fdc";
const colours = () =>
  document.documentElement.dataset.wornScheme === "light" ? DAY : FIRE;

const pen = (points: number[][]) =>
  `M${points.map(([x = 0, y = 0]) => `${f(x)} ${f(y)}`).join("L")}z`;

/** One share of a trail, cut square to the slant at both ends. */
function trail(
  k: Kind,
  tan: number,
  radius: number,
  angle: number,
  reach: number,
  from: number,
  to: number,
) {
  const at = (t: number) => {
    const r = k.heart + (reach - k.heart) * t;
    const x = r * Math.cos(angle);
    return [
      x,
      r * Math.sin(angle) + k.fall * reach * reach * t * t - tan * x,
    ] as const;
  };
  const steps = Math.max(2, Math.round((to - from) * 6) + 1);
  const left: number[][] = [];
  const right: number[][] = [];
  for (let i = 0; i <= steps; i++) {
    const t = from + ((to - from) * i) / steps;
    const [x, y] = at(t);
    const [ax, ay] = at(t - 0.02);
    const [bx, by] = at(t + 0.02);
    const long = Math.hypot(bx - ax, by - ay);
    const half = (k.width * Math.min(1, reach + 0.12) * (0.25 + 0.75 * t)) / 2;
    const dx = ((bx - ax) / long) * half;
    const dy = ((by - ay) / long) * half;
    const slant = i % steps ? 0 : 0.55;
    left.push([(x - dy + dx * slant) * radius, (y + dx + dy * slant) * radius]);
    right.unshift([
      (x + dy - dx * slant) * radius,
      (y - dx - dy * slant) * radius,
    ]);
  }
  return pen([...left, ...right]);
}

/** Even steps, in an order nobody reads as one. */
const uneven = (i: number, count: number) => ((i * 5) % count) / (count - 1);
const between = ([a, b]: [number, number], share: number) =>
  a + (b - a) * share;

/** The four drawings of a burst, in the order they light. */
function trails(k: Kind, tan: number, radius: number) {
  const [short, long, tip] = k.colours;
  const out = [
    { colour: short, d: "", drop: 0 },
    { colour: long, d: "", drop: 0 },
    { colour: long, d: "", drop: 0.02 },
    { colour: tip, d: "", drop: 0.06 },
  ];
  const add = (
    layer: number,
    angle: number,
    reach: number,
    from: number,
    to: number,
  ) => {
    const piece = out[layer];
    if (piece) piece.d += trail(k, tan, radius, angle, reach, from, to);
  };
  for (let i = 0; i < k.count; i++) {
    const share = uneven(i, k.count);
    const angle = ((i + (share - 0.5) * 0.24) * PI2) / k.count - PI2 / 4;
    const reach = between(k.reach, share);
    const gap = 0.4 + 0.08 * uneven(i + 3, k.count);
    add(1, angle, reach, 0, gap);
    add(2, angle, reach, gap + 0.05, 0.81);
    add(3, angle, reach, 0.87, 1);
    add(
      0,
      ((i + 0.5) * PI2) / k.count - PI2 / 4,
      between(k.short, uneven(i + 6, k.count)),
      0,
      1,
    );
  }
  return out;
}

/** Its nose is at 0 0. */
function rocket(k: Tools, size: number, c = FIRE) {
  const [red = "", main = "", sky = ""] = c;
  const paint = (fill: string, d: string) => `<path fill="${fill}" d="${d}"/>`;
  return `<g transform="rotate(${f((Math.atan(k.tan) * 180) / Math.PI)})scale(${size})">${
    paint(
      c === DAY ? GREY : WOOD,
      "M7 34h5v66l22 -5q4 0 4 4l-1 6l-24 4q-6 0 -6 -6z",
    ) +
    paint(
      red,
      "M20 97.2l6 -1.4l1 10.7l-6 1zM30 95l5 -.6q3 .6 3 4l-.8 6.7l-6.2 1zM0 -4L13 21H-13zM-9 66l4 -2v15l-4 2zM-2 84l4 -2v18l-4 2z",
    ) +
    paint(main, "M-9 20H9V60H-9zM-2 65l4 -2v14l-4 2zM-10 86l4 -2v10l-4 2z") +
    paint(sky, "M-9 32L9 25V33L-9 40zM-9 47L9 40V48L-9 55z")
  }</g>`;
}

type At = { x: number; y: number };
const sheet = (k: Tools, inner: string) =>
  `<svg width="${k.width}" height="${k.height}" viewBox="0 0 ${k.width} ${k.height}">${inner}</svg>`;
const layer = (k: Tools, inside?: Element) =>
  k.part({ position: "absolute", inset: "0" }, inside);
/** A layer with a gap for everything on the page that takes a press: a burst
 * passes behind it. A row on the cut is higher than its own box by its climb. */
function behind(k: Tools) {
  const kept: HTMLElement[] = [];
  let gaps = "";
  for (const one of document.querySelectorAll<HTMLElement>(
    "nav,[role=group],[role=radiogroup],a[href],button,input,select,textarea,summary",
  )) {
    if (kept.some((other) => other.contains(one)) || !one.checkVisibility())
      continue;
    const { left, right, top, bottom, width, height } =
      one.getBoundingClientRect();
    if (width < 2 || height < 2 || bottom < 0 || top > k.height) continue;
    kept.push(one);
    const climb = Math.max(0, height - one.offsetHeight);
    gaps += pen([
      [left, top + climb],
      [right, top],
      [right, bottom - climb],
      [left, bottom],
    ]);
  }
  const piece = layer(k);
  piece.style.clipPath = `path(evenodd,"M0 0H${k.width}V${k.height}H0z${gaps}")`;
  return piece;
}
const night = (k: Tools, inside?: Element) => {
  const piece = layer(k, inside);
  piece.style.background = NAVY;
  return piece;
};

/** A shell: a rocket tied to a taped stick, sparks behind it, up along the cut's
 * own upright. */
function shell(
  k: Tools,
  o: At,
  inside: Element | undefined,
  delay: number,
  duration: number,
  c = FIRE,
) {
  const lean = k.tan;
  const piece = layer(k, inside);
  k.draw(sheet(k, rocket(k, k.wide ? 1.5 : 0.95, c)), piece);
  const far = k.height - o.y + 30;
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

/** It opens from the heart, one colour after the other: the trails are cut for
 * their full size and grow into it. Then the tips sink until `gone`. */
function open(
  k: Tools,
  o: At,
  radius: number,
  kind: Kind,
  inside: Element | undefined,
  delay: number,
  duration: number,
  step: number,
  gone: number,
  c = FIRE,
) {
  const box = layer(k, inside);
  for (const [i, { colour, d, drop }] of trails(
    kind,
    k.tan,
    radius,
  ).entries()) {
    const piece = layer(k, box);
    piece.style.transformOrigin = "0 0";
    k.draw(sheet(k, `<path fill="${c[colour]}" d="${d}"/>`), piece);
    const at = (scale: number, down = 0) =>
      `translate(${f(o.x)}px,${f(o.y + down)}px) scale(${scale})`;
    const time = delay + i * step;
    const all = Math.max(gone - time, duration + 1);
    k.play(
      piece,
      [
        { transform: at(0.04), easing: "cubic-bezier(.12,.78,.22,1)" },
        {
          transform: at(1),
          offset: duration / all,
          easing: "cubic-bezier(.4,0,.8,.6)",
        },
        { transform: at(1, radius * drop) },
      ],
      { duration: all, delay: time, easing: "linear" },
    );
    k.play(piece, [{ opacity: 0 }, { opacity: 1 }], {
      duration: 1,
      delay: time,
      composite: "replace",
    });
  }
  return box;
}

/** The hollow grows. Its edge is a burst too: a point for every trail, no two of
 * one reach. */
function hollow(k: Tools, o: At, r: number, points: number) {
  const count = LARGE.count;
  const edge: string[] = [];
  for (let i = 0; i < count; i++)
    for (const [u, v] of [
      [-0.5, 0],
      [-0.2, 0.3],
      [-0.12, 1],
      [0.12, 1],
      [0.2, 0.3],
    ] as const) {
      const a = ((i + u) * PI2) / count - PI2 / 4;
      const long = points * (0.5 + uneven(i, count));
      const d = Math.max(0.01, r * (1 + v * long));
      edge.push(
        `${f(o.x + d * Math.cos(a))}px ${f(o.y + d * Math.sin(a) - k.tan * d * Math.cos(a))}px`,
      );
    }
  return `polygon(evenodd,-9px -9px,calc(100% + 9px) -9px,calc(100% + 9px) calc(100% + 9px),-9px calc(100% + 9px),-9px -9px,${edge.join(",")},${edge[0]},-9px -9px)`;
}
function empty(
  k: Tools,
  piece: Element,
  o: At,
  to: number,
  delay: number,
  duration: number,
  points = 0.3,
) {
  k.play(
    piece,
    Array.from({ length: 15 }, (_, i) => ({
      offset: i / 14,
      clipPath: hollow(k, o, to * (i / 14) ** 2, points),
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
    open(k, o, radius, LARGE, all, 560, 520, 46, 1980);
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
    const all = behind(k);
    const { from } = k;
    const h = Math.min(36, from.height * 0.6);
    const step = (from.width * 1.5) / n;
    const up = k.wide ? 92 : 74;
    const at = (i: number, rise: number) =>
      `translate(${f(from.x + 8 + i * step + rise * k.tan)}px,${f(from.y - 5 - i * step * k.tan - rise)}px)`;
    for (let i = 0; i < n; i++) {
      const piece = k.part({ position: "absolute", left: "0", top: "0" }, all);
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
    const burst = open(k, o, radius, SMALL, all, 470, 210, 14, 890, c);
    empty(k, burst, o, radius * 1.4, 680, 210, 0);
  },
  /* One shell, one burst, once over the page and behind its controls. */
  goal(k) {
    const c = colours();
    const all = behind(k);
    const o = { x: k.width * (k.wide ? 0.44 : 0.52), y: k.height * 0.38 };
    const radius =
      (k.wide ? k.height * 0.62 : k.width * 0.82) * (k.working ? 0.7 : 1);
    shell(k, o, all, 0, 260, c);
    const burst = open(
      k,
      o,
      radius,
      k.working ? MIDDLE : LARGE,
      all,
      250,
      360,
      28,
      1070,
      c,
    );
    empty(k, burst, o, radius * 1.4, 630, 440, 0);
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
      [{ x: k.width * 0.27, y: k.height * 0.29 }, u * 0.72, MIDDLE, 130, 720],
      [{ x: k.width * 0.74, y: k.height * 0.47 }, u, LARGE, 460, 840],
    ] as const;
    for (const [q, radius, kind, at, gone] of first) {
      shell(k, q, all, at, 220);
      const burst = open(
        k,
        q,
        radius,
        kind,
        all,
        at + 210,
        340,
        24,
        gone + 220,
      );
      empty(k, burst, q, radius * 1.5, gone, 220, 0);
    }
    shell(k, o, all, 760, 250);
    open(k, o, far * 1.06, LAST, all, 1000, 440, 34, 1790);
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
