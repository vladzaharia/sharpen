import type { Moves, Tools } from "../stage";

/* One pie with a lattice crust. The strips weave across the screen, a slice is
   taken, and at the end of a game it is cut into as many slices as there were
   goals: the winner's are taken, the others stay in the tin. */

const { PI, cos, sin, max, min, hypot, ceil, atan } = Math;
const f = (value: number) => Math.round(value * 100) / 100;
const TAN = 0.0875;
const LEAN = atan(TAN);

const GOLD = {
  a: "#f6bd58",
  al: "#ffdf9c",
  b: "#e39a35",
  bl: "#f3b14c",
  d: "#b9651a",
  gap: "#d24d05",
  dim: "#a04e10",
};
type Dough = typeof GOLD;
const ROAST: Dough = {
  a: "#c56c24",
  al: "#dc8b40",
  b: "#ab5418",
  bl: "#c46c28",
  d: "#7a360a",
  gap: "#7d2406",
  dim: "#5c2605",
};
const day = () =>
  document.documentElement.dataset.wornScheme === "light"
    ? { field: "#f7d190", tin: "#eab565", type: "#2f1102", pie: ROAST }
    : { field: "#54280a", tin: "#381503", type: "#fff0cf", pie: GOLD };

type At = { x: number; y: number };
type Box = [number, number, number, number];
let ids = 0;

/* The lattice is drawn on a square grid and laid down by one matrix: the first
   axis is the cut, the second one is steep. */
const STEEP = (62 * PI) / 180;
const M = [cos(LEAN), -sin(LEAN), cos(STEEP), sin(STEEP)] as const;
const DET = M[0] * M[3] - M[1] * M[2];
const matrix = (x: number, y: number) =>
  `matrix(${[...M, x, y].map((v) => +v.toFixed(4)).join(",")})`;

/** A strip cut with a pastry wheel, from `from` over `long`, centred on `c`. */
function ribbon(
  from: number,
  long: number,
  P: number,
  c: number,
  upright: boolean,
) {
  const tooth = P / 6;
  const deep = P * 0.03;
  const half = P * 0.29;
  const n = Math.round(long / tooth);
  const saw = (way: number) =>
    Array.from({ length: n }, () =>
      upright
        ? `l${f(-way * deep)} ${f((way * tooth) / 2)}l${f(way * deep)} ${f((way * tooth) / 2)}`
        : `l${f((way * tooth) / 2)} ${f(-way * deep)}l${f((way * tooth) / 2)} ${f(way * deep)}`,
    ).join("");
  return upright
    ? `M${f(c + half)} ${f(from)}${saw(1)}h${f(-2 * half)}${saw(-1)}z`
    : `M${f(from)} ${f(c - half)}${saw(1)}v${f(2 * half)}${saw(-1)}z`;
}

/** The strips that cover a box round 0,0. */
function lattice([x0, y0, x1, y1]: Box, P: number, c: Dough) {
  const w = P * 0.58;
  const U: number[] = [];
  const V: number[] = [];
  for (const [x, y] of [
    [x0, y0],
    [x1, y0],
    [x0, y1],
    [x1, y1],
  ] as const) {
    U.push((x * M[3] - y * M[2]) / DET);
    V.push((y * M[0] - x * M[1]) / DET);
  }
  const i0 = ceil(min(...U) / P - 0.9);
  const i1 = ceil(max(...U) / P - 0.1);
  const j0 = ceil(min(...V) / P - 0.9);
  const j1 = ceil(max(...V) / P - 0.1);
  const nu = i1 - i0 + 1;
  const nv = j1 - j0 + 1;
  const u = (i0 - 0.5) * P;
  const v = (j0 - 0.5) * P;
  const shade = `fill="${c.dim}" fill-opacity=".62"`;
  const b = Array.from(
    { length: nu },
    (_, n) =>
      `<path fill="${c.b}" d="${ribbon(v, nv * P, P, (i0 + n) * P, true)}"/><path fill="${c.bl}" d="M${f((i0 + n) * P - w / 2)} ${f(v)}h${f(w * 0.3)}v${f(nv * P)}h${f(-w * 0.3)}z"/>`,
  );
  const a = Array.from({ length: nv }, (_, n) => {
    const j = j0 + n;
    const y = j * P;
    let hole = `M${f(u - P)} ${f(y - P)}h${f((nu + 2) * P)}v${f(2 * P)}h${f(-(nu + 2) * P)}z`;
    let under = "";
    let over = "";
    for (let i = i0; i <= i1; i++) {
      if ((i + j) & 1) {
        /* The steep strip is on top: an opening it shows through. */
        hole += ribbon(y - P / 2, P, P, i * P, true);
        for (const s of [-1, 1])
          under += `M${f(i * P + s * (w / 2 + P * 0.03))} ${f(y - w / 2)}h${f(s * w * 0.13)}v${f(w)}h${f(-s * w * 0.13)}z`;
      } else
        for (const s of [-1, 1])
          over += `M${f(i * P - w / 2)} ${f(y + s * (w / 2 + P * 0.03))}v${f(s * w * 0.13)}h${f(w)}v${f(-s * w * 0.13)}z`;
    }
    return {
      hole,
      under: `<path ${shade} d="${under}"/>`,
      over: `<path ${shade} d="${over}"/>`,
      strip: `<path fill="${c.a}" d="${ribbon(u, nu * P, P, y, false)}"/><path fill="${c.al}" d="M${f(u)} ${f(y - w / 2)}h${f(nu * P)}v${f(w * 0.3)}h${f(-nu * P)}z"/>`,
    };
  });
  return { a, b, u, v, wide: nu * P, high: nv * P };
}

const woven = (l: ReturnType<typeof lattice>) =>
  l.b.join("") +
  l.a
    .map((s) => {
      const id = `tg-${++ids}`;
      return `${s.over}<clipPath id="${id}"><path clip-rule="evenodd" d="${s.hole}"/></clipPath><g clip-path="url(#${id})">${s.strip}</g>${s.under}`;
    })
    .join("");

/* The crimped edge: one pinch of dough on a rim 1 wide and 1 high. */
type Step = "C" | "L" | "z" | readonly [number, number];
const PINCH: Step[] = [
  [0, 0],
  "C",
  [-0.2, 0.3],
  [-0.22, 0.78],
  [0.2, 0.94],
  "C",
  [0.56, 1.06],
  [1.04, 0.98],
  [1.16, 0.68],
  "L",
  [1.3, 0],
  "z",
];
const LIT: Step[] = [
  [0, 0],
  "C",
  [-0.2, 0.3],
  [-0.22, 0.78],
  [0.2, 0.94],
  "C",
  [0.06, 0.7],
  [0.08, 0.34],
  [0.26, 0],
  "z",
];
const BAKED: Step[] = [
  [0.66, 0.99],
  "C",
  [0.9, 0.98],
  [1.08, 0.9],
  [1.16, 0.68],
  "L",
  [1.3, 0],
  [0.92, 0],
  "C",
  [0.76, 0.3],
  [0.74, 0.76],
  [0.66, 0.99],
  "z",
];
type Place = (u: number, v: number) => [number, number];
const trace = (shape: Step[], at: Place) =>
  `M${shape
    .map((p) =>
      typeof p === "string"
        ? p
        : at(...p)
            .map(f)
            .join(" "),
    )
    .join(" ")}`;
function crimp(n: number, at: Place, c: Dough) {
  let s = "";
  for (let i = 0; i < n; i++) {
    const q: Place = (u, v) => at(i + u, v);
    s += `<path fill="${c.a}" d="${trace(PINCH, q)}"/><path fill="${c.d}" d="${trace(BAKED, q)}"/><path fill="${c.al}" d="${trace(LIT, q)}"/>`;
  }
  return s;
}
/** The rim of a pie with radius r, from one angle to another. */
function rim(r: number, h: number, c: Dough, from = 0, to = 2 * PI) {
  const n = ceil(((to - from) * r) / (h * 0.92));
  const step = (to - from) / n;
  return crimp(
    n,
    (u, v) => {
      const a = from + u * step;
      const q = r - h + v * h;
      return [q * cos(a), q * sin(a)];
    },
    c,
  );
}
const size = (r: number) => ({ P: max(20, r * 0.46), h: max(12, r * 0.16) });
/** The whole pie round 0,0; `from` and `to` are the part of the rim seen. */
function pie(r: number, c: Dough, from?: number, to?: number, box?: Box) {
  const { P, h } = size(r);
  const q = r - h * 0.8;
  const id = `tg-${++ids}`;
  return `<clipPath id="${id}"><circle r="${f(q)}"/></clipPath><circle r="${f(q)}" fill="${c.gap}"/><g clip-path="url(#${id})"><g transform="${matrix(0, 0)}">${woven(lattice(box ?? [-r, -r, r, r], P, c))}</g></g><circle r="${f(r - h * 0.94)}" fill="none" stroke="${c.dim}" stroke-opacity=".62" stroke-width="${f(h * 0.24)}"/>${rim(r, h, c, from, to)}`;
}

const svg = (w: number, h: number, inner: string) =>
  `<svg width="${f(w)}" height="${f(h)}" viewBox="0 0 ${f(w)} ${f(h)}">${inner}</svg>`;
const moved = (o: At, inner: string) =>
  `<g transform="translate(${f(o.x)} ${f(o.y)})">${inner}</g>`;

/** A piece as large as the page, or as large as it is told. */
const layer = (
  k: Tools,
  inside?: Element,
  style: Partial<CSSStyleDeclaration> = {},
) =>
  k.part(
    {
      position: "absolute",
      left: "0",
      top: "0",
      width: "100%",
      height: "100%",
      ...style,
    },
    inside,
  );
const spot = (
  k: Tools,
  inside: Element,
  style: Partial<CSSStyleDeclaration> = {},
) =>
  k.part(
    {
      position: "absolute",
      left: "0",
      top: "0",
      width: "1px",
      height: "1px",
      ...style,
    },
    inside,
  );
const strip = (k: Tools, inside: Element, markup: string) => {
  const piece = spot(k, inside);
  k.draw(`<svg width="1" height="1">${markup}</svg>`, piece).style.overflow =
    "visible";
  return piece;
};

/** A polygon across the page along the cut. */
const band = (k: Tools, top: number, foot: number) => {
  const climb = k.width * k.tan;
  const y = (share: number) => f(share * (k.height + climb));
  return `polygon(0 ${y(top)}px,100% ${f(y(top) - climb)}px,100% ${f(y(foot) - climb)}px,0 ${y(foot)}px)`;
};
function wipe(
  k: Tools,
  piece: Element,
  from: [number, number],
  to: [number, number],
  timing: KeyframeAnimationOptions,
) {
  k.play(
    piece,
    [{ clipPath: band(k, ...from) }, { clipPath: band(k, ...to) }],
    timing,
  );
}

/** A piece of pie as an outline: from its middle, between two angles. */
const wedge = (o: At, from: number, to: number, r: number) =>
  `polygon(${f(o.x)}px ${f(o.y)}px,${Array.from({ length: 26 }, (_, i) => {
    const a = from + ((to - from) * i) / 25;
    return `${f(o.x + r * cos(a))}px ${f(o.y + r * sin(a))}px`;
  }).join()})`;

/** The living lattice round `o`: the steep strips fall in, then every strip on
 * the cut slides through, over and under. */
function weave(
  k: Tools,
  inside: Element,
  o: At,
  box: Box,
  P: number,
  c: Dough,
  t: { at: number; steep: number; wait: number; cut: number; each: number },
) {
  const l = lattice(box, P, c);
  const grid = spot(k, inside, {
    transformOrigin: "0 0",
    transform: `translate(${f(o.x)}px,${f(o.y)}px) ${matrix(0, 0)}`,
  });
  const long = max(l.wide, l.high);
  const easing = "cubic-bezier(.2,.75,.25,1)";
  l.b.forEach((markup, i) => {
    k.play(
      strip(k, grid, markup),
      [
        { transform: `translateY(${f(i % 2 ? long : -long)}px)` },
        { transform: "none" },
      ],
      {
        duration: t.each,
        delay: t.at + (i / l.b.length) * t.steep,
        easing,
        fill: "both",
      },
    );
  });
  l.a.forEach((s, i) => {
    const gate = spot(k, grid, { clipPath: `path(evenodd,"${s.hole}")` });
    const delay = t.at + t.wait + (i / l.a.length) * t.cut;
    k.play(
      strip(k, gate, s.strip),
      [
        { transform: `translateX(${f(i % 2 ? -long : long)}px)` },
        { transform: "none" },
      ],
      { duration: t.each, delay, easing, fill: "both" },
    );
    /* The shade where one strip lies on another, once it has arrived. */
    const late = {
      duration: 80,
      delay: delay + t.each * 0.6,
      fill: "both",
    } as const;
    const lies = strip(k, grid, s.over);
    grid.insertBefore(lies, gate);
    k.play(lies, [{ opacity: 0 }, { opacity: 1 }], late);
    k.play(strip(k, grid, s.under), [{ opacity: 0 }, { opacity: 1 }], late);
  });
}

/** Words or a score, on the lean. Set as text, never as markup. */
function words(
  k: Tools,
  inside: Element,
  lines: string[],
  px: number,
  { x, y }: At,
  fill: string,
) {
  const lean = f((LEAN * 180) / PI);
  const drawing = k.draw(
    svg(
      k.width,
      k.height,
      `<g fill="${fill}" text-anchor="middle" font-size="${f(px)}" font-weight="900" transform="translate(${f(x)} ${f(y)}) skewY(-${lean}) translate(${f(-x)} ${f(-y)})">${lines.map((_, i) => `<text x="${f(x)}" y="${f(y + i * px * 0.86)}"/>`).join("")}</g>`,
    ),
    inside,
  );
  drawing.style.fontFamily = "var(--heading)";
  drawing.style.fontStretch = "62%";
  drawing.style.position = "absolute";
  drawing.querySelectorAll("text").forEach((node, i) => {
    node.textContent = lines[i] ?? "";
  });
}

/** The strips weave across the screen, one slice is taken, and the sentence
 * stands in its place. Then the page is under it. */
function on(k: Tools) {
  const { width: W, height: H, wide } = k;
  const c = day();
  const page = layer(k, undefined, { background: c.tin });
  const o = { x: W * 0.5, y: H * (wide ? 0.02 : 0.09) };
  const r = H * (wide ? 0.92 : 0.85);
  const { h } = size(r * 0.8);
  const P = wide ? 118 : 84;
  const half = ((wide ? 51 : 42) * PI) / 180;
  const axis = PI / 2 + LEAN;
  const far = 2 * hypot(W, H);
  const reach = min(r, hypot(W, H));
  const box: Box = [
    max(-reach, -o.x),
    max(-reach, -o.y),
    min(reach, W - o.x),
    min(reach, H - o.y),
  ];
  const px = wide ? min(W * 0.135, H * 0.22) : W * 0.25;
  words(
    k,
    page,
    wide ? ["Save room", "for the third"] : ["Save room", "for the", "third"],
    px,
    { x: W * 0.5, y: H * (wide ? 0.58 : 0.49) },
    c.type,
  );
  const cuts: [number, number][] = [
    [axis + half - 0.003, axis - half + 0.003 + 2 * PI],
    [axis - half, axis + half],
  ];
  cuts.forEach(([from, to], n) => {
    const sweep = layer(k, page);
    const part = layer(k, sweep, { clipPath: wedge(o, from, to, far) });
    const inner = layer(k, part, {
      clipPath: `circle(${f(r - h * 0.8)}px at ${f(o.x)}px ${f(o.y)}px)`,
      background: c.pie.gap,
    });
    weave(k, inner, o, box, P, c.pie, {
      at: 60,
      steep: 160,
      wait: 140,
      cut: 240,
      each: 260,
    });
    k.draw(
      svg(W, H, moved(o, rim(r, h, c.pie, -0.1, PI + 0.1))),
      part,
    ).style.position = "absolute";
    wipe(k, sweep, [0, 0], [0, 1], {
      duration: 200,
      easing: k.settle,
      fill: "both",
    });
    if (n === 1)
      k.play(
        part,
        [
          { transform: "none" },
          { transform: `translate(${f(-H * 1.1 * TAN)}px,${f(H * 1.1)}px)` },
        ],
        {
          duration: 420,
          delay: 720,
          easing: "cubic-bezier(.6,0,.7,.8)",
          fill: "both",
        },
      );
  });
  /* The page opens from the middle of the pie, the way a pie is eaten. */
  k.play(
    page,
    Array.from({ length: 9 }, (_, i) => {
      const open = 0.001 + (PI - 0.002) * (i / 8);
      return { clipPath: wedge(o, axis + open, axis + 2 * PI - open, far) };
    }),
    {
      duration: 380,
      delay: 1580,
      easing: "cubic-bezier(.55,0,.5,1)",
      fill: "forwards",
    },
  );
}

/** A strip steep and a strip on the cut cross at the answer and slide on. The
 * word in the button stays free. */
function arrive(k: Tools) {
  const c = day().pie;
  const { x, y, width, height } = k.from;
  const P = k.working ? 28 : max(38, min(64, width / 2.6));
  const n = k.working ? 0.5 : 1;
  const o = { x: x + width / 2, y: y + height / 2 };
  const m = 3;
  const l = lattice([-P * 0.7 * n, -P * 0.3, P * 0.7 * n, P * 0.3], P, c);
  const page = layer(k, undefined, {
    clipPath: `path(evenodd,"M-400 -400H${f(k.width + 400)}V${f(k.height + 400)}H-400zM${f(x - m)} ${f(y - m)}h${f(width + 2 * m)}v${f(height + 2 * m)}h${f(-width - 2 * m)}z")`,
  });
  const grid = spot(k, page, {
    transformOrigin: "0 0",
    transform: `translate(${f(o.x)}px,${f(o.y)}px) ${matrix(0, 0)}`,
    clipPath: `path("M${f(l.u)} ${f(l.v)}h${f(l.wide)}v${f(l.high)}h${f(-l.wide)}z")`,
  });
  const go = (piece: Element, axis: string, far: number, delay: number) =>
    k.play(
      piece,
      [
        {
          transform: `${axis}(${f(-far)}px)`,
          easing: "cubic-bezier(.15,.7,.3,1)",
        },
        { transform: "none", offset: 0.42 },
        { transform: "none", offset: 0.6, easing: "cubic-bezier(.6,0,.8,.5)" },
        { transform: `${axis}(${f(far)}px)` },
      ],
      { duration: 640, delay, easing: "linear", fill: "both" },
    );
  l.b.forEach((markup, i) => {
    go(
      strip(k, grid, markup),
      "translateY",
      (i % 2 ? 1.02 : -1.02) * l.high,
      i * 30,
    );
  });
  l.a.forEach((s, i) => {
    const gate = spot(k, grid, { clipPath: `path(evenodd,"${s.hole}")` });
    go(
      strip(k, gate, s.strip),
      "translateX",
      (i % 2 ? -1.02 : 1.02) * l.wide,
      90 + i * 30,
    );
  });
}

/** One slice crosses the whole page, point first. */
function goal(k: Tools) {
  const c = day().pie;
  const L = k.width * (k.working ? 0.6 : k.wide ? 0.62 : 1.25);
  const half = k.wide ? 0.36 : 0.42;
  const y = min(
    k.height * 0.62,
    max(k.height * 0.36, k.from.y + k.from.height / 2),
  );
  const d = L * sin(half) + 30;
  const piece = k.part({
    position: "absolute",
    left: "0",
    top: "0",
    width: `${f(L)}px`,
    height: `${f(2 * d)}px`,
    transformOrigin: `${f(L)}px ${f(d)}px`,
  });
  const cut = layer(k, piece, {
    clipPath: wedge({ x: L, y: d }, PI - half, PI + half, L + 6),
  });
  k.draw(
    svg(
      L,
      2 * d,
      moved(
        { x: L, y: d },
        pie(L, c, PI - half - 0.1, PI + half + 0.1, [-L, -d, 0, d]),
      ),
    ),
    cut,
  );
  const to = (x: number) =>
    `translate(${f(x)}px,${f(y - d + (k.width * 0.62 - x - L) * TAN)}px) rotate(${f(-LEAN)}rad)`;
  k.play(
    piece,
    [
      { transform: to(-L - 40), easing: "cubic-bezier(.12,.75,.3,1)" },
      { transform: to(k.width * 0.9 - L), offset: 0.42 },
      {
        transform: to(k.width * 0.96 - L),
        offset: 0.62,
        easing: "cubic-bezier(.7,0,.9,.6)",
      },
      { transform: to(k.width + 60) },
    ],
    { duration: 1000, easing: "linear", fill: "both" },
  );
}

/** The pie is woven and cut into as many slices as there were goals. The
 * winner's are taken, the others stay in the tin, the score stands beside. */
function win(k: Tools) {
  const { width: W, height: H, wide } = k;
  const c = day();
  const page = layer(k, undefined, { background: c.field });
  const o = wide ? { x: W * 0.74, y: H * 0.5 } : { x: W * 0.64, y: H * 0.34 };
  const r = wide ? min(H * 0.56, W * 0.34) : min(W * 0.6, H * 0.3);
  const { P, h } = size(r);
  const score = k.final.match(/(\d{1,2})\D+(\d{1,2})/);
  const goals = score ? [Number(score[1]), Number(score[2])] : [3, 3];
  const us = max(...goals);
  const n = max(2, us + min(...goals));
  const step = (2 * PI) / n;
  const from = -PI / 2;
  wipe(k, page, [0, 0], [0, 1], {
    duration: 200,
    easing: k.settle,
    fill: "both",
  });
  k.draw(
    svg(W, H, moved(o, `<circle r="${f(r * 0.94)}" fill="${c.tin}"/>`)),
    page,
  ).style.position = "absolute";
  if (score) {
    const px = (wide ? min(W * 0.26, H * 0.46) : W * 0.5) * (us > 9 ? 0.74 : 1);
    const at = layer(k, page);
    words(
      k,
      at,
      [`${score[1]}–${score[2]}`],
      px,
      {
        x: W * (wide ? 0.2 : 0.45),
        y: H * (wide ? 0.5 : 0.83) + (wide ? px * 0.36 : 0),
      },
      c.type,
    );
    k.play(at, [{ opacity: 0 }, { opacity: 1 }], {
      duration: 90,
      delay: 600,
      fill: "both",
    });
  }
  const disc = layer(k, page, {
    clipPath: `circle(${f(r - h * 0.8)}px at ${f(o.x)}px ${f(o.y)}px)`,
    background: c.pie.gap,
  });
  weave(k, disc, o, [max(-r, -o.x), -r, min(r, W - o.x), r], P, c.pie, {
    at: 80,
    steep: 120,
    wait: 90,
    cut: 170,
    each: 240,
  });
  const ring = layer(k, page);
  k.draw(svg(W, H, moved(o, rim(r, h, c.pie))), ring);
  k.play(
    ring,
    Array.from({ length: 11 }, (_, i) => ({
      clipPath: wedge(o, from, from + (2 * PI * i) / 10, i ? r * 1.3 : 0),
    })),
    {
      duration: 300,
      delay: 240,
      easing: "cubic-bezier(.4,0,.3,1)",
      fill: "both",
    },
  );
  /* The woven pie gives way to the same pie in slices. */
  for (const piece of [disc, ring])
    k.play(piece, [{ visibility: "visible" }, { visibility: "hidden" }], {
      duration: 1,
      delay: 620,
      fill: "forwards",
    });
  for (let i = 0; i < n; i++) {
    const a = from + (i + 0.5) * step;
    const slice = layer(k, page, {
      clipPath: wedge(o, a - step / 2, a + step / 2, r * 1.02),
    });
    k.draw(svg(W, H, moved(o, pie(r, c.pie))), slice);
    const lift = 760 + i * min(80, 380 / us);
    const total = lift + 320 - 640;
    const by = (d: number) =>
      `translate(${f(d * cos(a))}px,${f(d * sin(a))}px)`;
    const open: Keyframe[] = [
      { transform: "none", easing: "ease-out" },
      { transform: by(r * 0.02), offset: 80 / total },
    ];
    const rest: Keyframe[] =
      i < us
        ? [
            {
              transform: by(r * 0.02),
              offset: (lift - 640) / total,
              easing: "cubic-bezier(.5,0,.8,.6)",
            },
            { transform: by(r + hypot(W, H) / 2) },
          ]
        : [{ transform: by(r * 0.02) }];
    k.play(slice, [{ opacity: 0 }, { opacity: 1 }], {
      duration: 1,
      delay: 618,
      fill: "both",
    });
    k.play(slice, [...open, ...rest], {
      duration: total,
      delay: 640,
      easing: "linear",
      fill: "both",
    });
  }
  wipe(k, page, [0, 1], [1, 1], {
    duration: 260,
    delay: 1510,
    easing: "cubic-bezier(.5,0,.6,1)",
    fill: "forwards",
  });
}

/** A piece of the lattice with its rim rides the front of the cut. */
function change(k: Tools) {
  const c = day().pie;
  const b = k.wide ? 150 : 84;
  const h = k.wide ? 40 : 26;
  const long = k.height + 40;
  const lean = k.height * 0.09;
  const piece = k.part({ position: "absolute", left: "0", top: "-20px" });
  k.draw(
    svg(
      b + h,
      long,
      `<rect x="${h * 0.6}" width="${b}" height="${f(long)}" fill="${c.gap}"/><clipPath id="tg-change"><path d="M0 0H${b}V${f(long)}H0z"/></clipPath><g transform="translate(${f(h * 0.6)} 0)" clip-path="url(#tg-change)"><g transform="${matrix(b / 2, long / 2)}">${woven(lattice([-b / 2, -long / 2, b / 2, long / 2], k.wide ? 74 : 46, c))}</g></g>${crimp(ceil(long / h) + 3, (u, v) => [h - v * h, (u - 1) * h], c)}`,
    ),
    piece,
  );
  const skew = `skewX(${f((LEAN * 180) / PI)}deg)`;
  k.play(
    piece,
    [
      { transform: `translateX(${f(k.width + lean)}px) ${skew}` },
      { transform: `translateX(${f(-h - b - lean - 20)}px) ${skew}` },
    ],
    { duration: 300, easing: "cubic-bezier(.35,.2,.3,1)", fill: "both" },
  );
}

export const moves: Moves = {
  on,
  in: arrive,
  goal,
  win,
  change,
  pose: { on: 1400, goal: 500, win: 1420 },
};
