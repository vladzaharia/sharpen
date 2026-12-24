import type { Moves, Tools } from "../stage";

/* The corner of the goal: a web hung between bar and post, and the harvest moon
   behind it. The moon comes up and goes over; a goal tears the web. */

const { PI, cos, sin, max, min, hypot } = Math;
const f = (value: number) => Math.round(value * 100) / 100;
const FIELD = "#190f2b";
const MOON = "#ff8a1f";
const FRAME = "#f4eefc";
const WEB = "#a596c4";

type At = { x: number; y: number };
/** The corner of bar and post: `t` their width, `r` the web's reach, `s` a
 * thread's width, `d` how far the post runs down. */
type Web = At & { t: number; d: number; r: number; s: number };
type Disc = At & { r: number };

const SPOKES = 8;
/** A point of the web: `part` 0 at the bar, 1 at the post. */
const point = (k: Tools, w: Web, part: number, r: number): At => {
  const cut = Math.atan(k.tan);
  const a = PI - cut - part * (PI / 2 - cut);
  return { x: w.x + r * cos(a), y: w.y + r * sin(a) };
};
const at = (k: Tools, w: Web, part: number, r: number) => {
  const p = point(k, w, part, r);
  return `${f(p.x)} ${f(p.y)}`;
};
const rounds = (w: Web) =>
  Array.from(
    { length: 7 },
    (_, j) => w.r * (0.1 + 0.9 * ((j + 1) / 7) ** 1.25),
  );
const spoke = (k: Tools, w: Web, i: number) =>
  `M${f(w.x)} ${f(w.y)}L${at(k, w, i / SPOKES, w.r * (i % 2 ? 1.07 : 1.16))}`;
function round(k: Tools, w: Web, r: number, from = 0, to = SPOKES) {
  let d = `M${at(k, w, from / SPOKES, r)}`;
  for (let i = from; i < to; i++)
    d += `Q${at(k, w, (i + 0.5) / SPOKES, r * 0.86)} ${at(k, w, (i + 1) / SPOKES, r)}`;
  return d;
}
function threads(k: Tools, w: Web, from = 0, to = SPOKES) {
  let d = "";
  for (let i = max(1, from); i <= min(SPOKES - 1, to); i++) d += spoke(k, w, i);
  return (
    d +
    rounds(w)
      .map((r) => round(k, w, r, from, to))
      .join("")
  );
}

const line = (d: string, color: string, width: number) =>
  `<path fill="none" stroke="${color}" stroke-width="${width}" d="${d}"/>`;
const sheet = (k: Tools, inner: string) =>
  `<svg width="${k.width}" height="${k.height}" viewBox="0 0 ${k.width} ${k.height}">${inner}</svg>`;
const layer = (k: Tools, inside?: Element) =>
  k.part({ position: "absolute", inset: "0" }, inside);
const night = (k: Tools) => {
  const piece = layer(k);
  piece.style.background = FIELD;
  return piece;
};
/** A polygon across the page along the cut, from `top` to `foot`, both given at
 * the left edge in shares of the page and its climb. */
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

/** Bar and post, one piece. */
function frame(k: Tools, w: Web, inside: Element) {
  const { x, y, t, d } = w;
  const left = -20;
  const end = y + (x - left) * k.tan;
  k.draw(
    sheet(
      k,
      `<path fill="${FRAME}" d="M${f(x + t)} ${f(y - t - k.tan * t)}V${f(d)}H${f(x)}V${f(y)}L${left} ${f(end)}V${f(end - t)}z"/>`,
    ),
    layer(k, inside),
  );
}

/** A moon on the move. What lies in it stands still on the page, so a thread
 * changes color exactly where the moon is and words are seen only on it. */
function lens(
  k: Tools,
  inside: Element,
  moon: Disc,
  way: [number, number, string?][],
) {
  const end = way.at(-1)?.[0] ?? 1;
  const go = (piece: Element, sign: number) =>
    k.play(
      piece,
      way.map(([time, drop, easing = "linear"]) => ({
        transform: `translateY(${f(sign * drop)}px)`,
        offset: time / end,
        easing,
      })),
      { easing: "linear", duration: end, fill: "both" },
    );
  const out = layer(k, inside);
  out.style.clipPath = `circle(${f(moon.r)}px at ${f(moon.x)}px ${f(moon.y)}px)`;
  const disc = k.part(
    {
      position: "absolute",
      left: `${f(moon.x - moon.r)}px`,
      top: `${f(moon.y - moon.r)}px`,
      width: `${f(2 * moon.r)}px`,
      height: `${f(2 * moon.r)}px`,
      background: MOON,
    },
    out,
  );
  disc.dataset.moon = "";
  const still = layer(k, out);
  go(out, 1);
  go(still, -1);
  return still;
}

/** Hung thread by thread: the spokes shoot out of the corner, then each round is
 * laid from one side to the other and the next one back. */
function weave(k: Tools, inside: Element, w: Web, color: string, at_: number) {
  const spokes = k.draw(
    sheet(
      k,
      Array.from({ length: SPOKES - 1 }, (_, i) =>
        line(spoke(k, w, i + 1), color, w.s),
      ).join(""),
    ),
    layer(k, inside),
  );
  [...spokes.querySelectorAll("path")].forEach((path, i) => {
    path.style.transformOrigin = `${f(w.x)}px ${f(w.y)}px`;
    path.style.vectorEffect = "non-scaling-stroke";
    k.play(path, [{ transform: "scale(0)" }, { transform: "none" }], {
      duration: 150,
      delay: at_ + i * 26,
      easing: k.settle,
      fill: "both",
    });
  });
  rounds(w).forEach((r, j) => {
    const piece = layer(k, inside);
    k.draw(sheet(k, line(round(k, w, r), color, w.s)), piece);
    const far = (part: number) => {
      const p = point(k, w, part, w.r * 1.6);
      return `${f(p.x)}px ${f(p.y)}px`;
    };
    const corner = `${f(w.x)}px ${f(w.y)}px`;
    const from = far(j % 2 ? 1.02 : -0.02);
    const to = far(j % 2 ? -0.02 : 1.02);
    k.play(
      piece,
      [
        { clipPath: `polygon(${corner},${from},${from})` },
        { clipPath: `polygon(${corner},${from},${to})` },
      ],
      { duration: 150, delay: at_ + 170 + j * 58, fill: "both" },
    );
  });
}

/** Torn at a hit: one half folds up onto the bar, the other onto the post. */
function tear(k: Tools, inside: Element, w: Web, color: string, delay: number) {
  const cut = f((Math.atan(k.tan) * 180) / PI);
  for (const [from, to] of [
    [0, SPOKES / 2],
    [SPOKES / 2, SPOKES],
  ] as const) {
    const piece = layer(k, inside);
    k.draw(sheet(k, line(threads(k, w, from, to), color, w.s)), piece);
    piece.style.transformOrigin = `${f(w.x)}px ${f(w.y)}px`;
    const folded = (v: number) =>
      from ? `scaleX(${v})` : `skewY(-${cut}deg) scaleY(${v}) skewY(${cut}deg)`;
    k.play(
      piece,
      [1, 0.1, 0.26, 0.13].map((v, i) => ({
        transform: folded(v),
        offset: [0, 0.45, 0.7, 1][i] ?? 1,
        easing: "cubic-bezier(.2,.7,.4,1)",
      })),
      { easing: "linear", duration: 420, delay, fill: "both" },
    );
  }
}

/** A piece drawn round its own middle, to be flown by `transform`. */
function loose(k: Tools, inside: Element, inner: string) {
  const piece = k.part(
    { position: "absolute", left: "0", top: "0", opacity: "0" },
    inside,
  );
  k.draw(`<svg width="1" height="1" overflow="visible">${inner}</svg>`, piece);
  return piece;
}

/** One puck, up from the left and into the corner, with its streak. */
function shoot(k: Tools, inside: Element, w: Web, delay: number, long: number) {
  const s = w.r * (k.wide ? 0.1 : 0.14);
  const x = w.x - w.r * 0.3;
  const y = w.y + w.r * 0.3;
  const left = -s * 2;
  const low = min(k.height * 0.92, y + (x - left) * 1.25);
  const lean = f((Math.atan2(y - low, x - left) * 180) / PI);
  const tail = hypot(x - left, y - low) * 0.42;
  const streak = loose(
    k,
    inside,
    `<path fill="${FRAME}" d="M${f(-tail)} 0L0 ${f(-s * 0.17)}V${f(s * 0.17)}z"/>`,
  );
  k.play(
    streak,
    [
      {
        transform: `translate(${f(left)}px,${f(low)}px) rotate(${lean}deg)`,
        opacity: 1,
      },
      {
        transform: `translate(${f(x)}px,${f(y)}px) rotate(${lean}deg)`,
        opacity: 1,
        offset: 0.99,
      },
      { opacity: 0 },
    ],
    { easing: "linear", duration: long, delay, fill: "forwards" },
  );
  const puck = loose(
    k,
    inside,
    `<path fill="#000" d="M${f(-s)} 0V${f(s * 0.5)}A${f(s)} ${f(s * 0.36)} 0 0 0 ${f(s)} ${f(s * 0.5)}V0z"/><ellipse rx="${f(s)}" ry="${f(s * 0.36)}" fill="#64557f"/>`,
  );
  const to = (u: number, v: number, size: number, turn: number) =>
    `translate(${f(u)}px,${f(v)}px) rotate(${turn}deg) scale(${size})`;
  k.play(
    puck,
    [
      { transform: to(left, low, 2.1, -24), opacity: 1 },
      {
        transform: to(x, y, 1, -14),
        opacity: 1,
        offset: long / (long + 130),
      },
      {
        transform: to(x + w.r * 0.12, y - w.r * 0.1, 0.42, 4),
        opacity: 1,
        offset: 0.99,
      },
      { opacity: 0 },
    ],
    { easing: "linear", duration: long + 130, delay, fill: "forwards" },
  );
}

/** Ends of thread, let go at the hit. */
function fall(
  k: Tools,
  inside: Element,
  w: Web,
  delay: number,
  count: number,
  long: number,
) {
  for (let i = 0; i < count; i++) {
    const u = (i * 0.618) % 1;
    const v = (i * 0.755 + 0.17) % 1;
    const { x, y } = point(k, w, u, w.r * (0.25 + 0.75 * v));
    const size = w.r * (0.07 + 0.09 * ((i * 0.27) % 1));
    const turn = (i % 2 ? 1 : -1) * (60 + 90 * v);
    const lean = u * 85;
    const down = y + k.height * (0.5 + 0.6 * ((i * 0.71) % 1));
    const end = loose(
      k,
      inside,
      line(
        `M${f(-size / 2)} 0Q0 ${f(size * 0.3)} ${f(size / 2)} 0`,
        FRAME,
        f(w.s * 1.3),
      ),
    );
    const start = `translate(${f(x)}px,${f(y)}px) rotate(${f(-lean)}deg)`;
    k.play(
      end,
      [
        { transform: start, opacity: 0 },
        {
          transform: start,
          opacity: 1,
          offset: 0.01,
          easing: "cubic-bezier(.4,.1,.8,.7)",
        },
        {
          transform: `translate(${f(x - w.r * (0.05 + 0.5 * v))}px,${f(down)}px) rotate(${f(turn - lean)}deg)`,
          opacity: 1,
          offset: 0.99,
        },
        { opacity: 0 },
      ],
      {
        easing: "linear",
        duration: long,
        delay: delay + (i % 5) * 14,
        fill: "both",
      },
    );
  }
}

/** Lines of the theme's own words, or the score, on the cut. */
function words(
  k: Tools,
  inside: Element,
  lines: string[],
  size: number,
  { x, y }: At,
) {
  const cut = f((Math.atan(k.tan) * 180) / PI);
  const svg = k.draw(
    sheet(
      k,
      `<g fill="${FIELD}" text-anchor="middle" font-size="${f(size)}" font-weight="900" transform="translate(${f(x)} ${f(y)}) skewY(-${cut}) translate(${f(-x)} ${f(-y)})">${lines.map((_, i) => `<text x="${f(x)}" y="${f(y + i * size * 0.86)}"/>`).join("")}</g>`,
    ),
    layer(k, inside),
  );
  svg.style.fontFamily = "var(--heading)";
  svg.style.fontStretch = "62%";
  svg.querySelectorAll("text").forEach((node, i) => {
    node.textContent = lines[i] ?? "";
  });
}

/** The corner as it hangs over a whole page. */
const corner = (k: Tools, y: number, wide: number, narrow: number): Web =>
  k.wide
    ? {
        x: k.width - 84,
        y: k.height * y,
        t: 11,
        d: k.height * 1.1,
        r: k.height * wide,
        s: 1.8,
      }
    : {
        x: k.width - 18,
        y: k.height * y,
        t: 7,
        d: k.height * 1.1,
        r: k.width * narrow,
        s: 1.3,
      };

/** The web is hung thread by thread, then the moon comes up with the sentence
 * on it and goes on over the top. */
function on(k: Tools) {
  const { width: W, height: H, wide } = k;
  const page = night(k);
  const w = corner(k, 0.13, 0.47, 0.62);
  const moon = wide
    ? { x: W * 0.42, y: H * 0.62, r: H * 0.56 }
    : { x: W * 0.5, y: H * 0.61, r: W * 0.6 };
  // A tall tablet has a moon far wider than its words may be.
  const size = Math.min(moon.r * 0.4, W * 0.24);
  wipe(k, page, [1, 1], [0, 1], {
    duration: 320,
    easing: k.settle,
    fill: "both",
  });
  const sky = layer(k, page);
  const low = H - moon.y + moon.r + 20;
  const dark = lens(k, page, moon, [
    [0, low],
    [420, low, "cubic-bezier(.2,.75,.25,1)"],
    [1060, 0],
    [1500, 0, "cubic-bezier(.6,0,.85,.5)"],
    [1960, -moon.y - moon.r - 30],
  ]);
  weave(k, sky, w, WEB, 200);
  weave(k, dark, w, FIELD, 200);
  frame(k, w, page);
  words(k, dark, ["Top shelf", "needs", "dusting"], size, {
    x: moon.x,
    y: moon.y - size * 0.5,
  });
  wipe(k, page, [0, 1], [0, -0.08], {
    duration: 400,
    delay: 1560,
    easing: "cubic-bezier(.5,0,.6,1)",
    fill: "forwards",
  });
}

/** One night after another: the moon comes up behind the answer and sets again,
 * from a crescent to full and back. */
function arrive(k: Tools) {
  const phases = k.working ? [-0.5, 1, 0.5] : [-0.6, 0, 0.5, 1, 0.5, 0, -0.6];
  const count = phases.length;
  const r = max(14, min(24, (k.from.width || 120) / 7.6));
  const step = r * 2.2;
  const left = max(6, min(k.from.x, k.width - step * count - 6));
  const light = document.documentElement.dataset.wornScheme === "light";
  phases.forEach((q, i) => {
    const x = left + step * (i + 0.5);
    const y = k.from.y + (k.from.x - x) * k.tan + 1;
    const size = 2 * r + 6;
    const lit =
      q === 1
        ? `M0 ${-r}a${r} ${r} 0 0 1 0 ${2 * r}a${r} ${r} 0 0 1 0 ${-2 * r}z`
        : `M0 ${f(-r)}A${f(r)} ${f(r)} 0 0 1 0 ${f(r)}${q ? `A${f(r * 1.25)} ${f(r * 1.25)} 0 0 ${q < 0 ? 0 : 1} 0 ${f(-r)}` : ""}z`;
    const night_ = k.part({
      position: "absolute",
      left: `${f(x - size / 2)}px`,
      top: `${f(y - size)}px`,
      width: `${f(size)}px`,
      height: `${f(size)}px`,
      clipPath: `polygon(0 -40px,100% -40px,100% ${f(size - (size / 2) * k.tan)}px,0 ${f(size + (size / 2) * k.tan)}px)`,
    });
    const rising = layer(k, night_);
    k.draw(
      `<svg width="${f(size)}" height="${f(size)}"><g transform="translate(${f(size / 2)} ${f(size / 2)}) scale(${i > (count - 1) / 2 ? -1 : 1} 1) rotate(18)"><circle r="${f(r)}" fill="${light ? FIELD : "#4b3a70"}"/><path fill="${light ? "#fff0dc" : MOON}" d="${lit}"/></g></svg>`,
      rising,
    );
    const under = `translateY(${f(size)}px)`;
    const up = "translateY(-2px)";
    k.play(
      rising,
      [
        { transform: under, offset: 0, easing: "cubic-bezier(.2,.8,.3,1)" },
        { transform: up, offset: 0.4 },
        { transform: up, offset: 0.6, easing: "cubic-bezier(.7,0,.8,.2)" },
        { transform: under, offset: 1 },
      ],
      {
        easing: "linear",
        duration: 540,
        delay: i * (k.working ? 90 : 52),
        fill: "both",
      },
    );
  });
}

/** Over the top of the page: the corner, the web, one shot, and the corner is
 * clean. */
function goal(k: Tools) {
  const { width: W, height: H, wide } = k;
  const foot = H * (wide ? 0.72 : 0.56);
  const drop = layer(k);
  const panel = layer(k, drop);
  panel.style.background = FIELD;
  panel.style.clipPath = `polygon(0 0,100% 0,100% ${f(foot - W * k.tan)}px,0 ${f(foot)}px)`;
  const w = corner(k, 0.1, 0.5, 0.72);
  const moon = wide
    ? { x: W * 0.66, y: H * 0.68, r: H * 0.5 }
    : { x: W * 0.52, y: H * 0.52, r: W * 0.56 };
  const sky = layer(k, panel);
  const dark = lens(k, panel, moon, [
    [0, moon.r],
    [90, moon.r * 0.9, "cubic-bezier(.2,.75,.25,1)"],
    [360, 0],
    [1080, 0],
  ]);
  tear(k, sky, w, WEB, 455);
  tear(k, dark, w, FIELD, 455);
  frame(k, w, panel);
  shoot(k, panel, w, 250, 205);
  fall(k, panel, w, 455, k.working ? 6 : 12, 560);
  const up = `translateY(${f(-foot - 10)}px)`;
  k.play(
    drop,
    [
      { transform: up, offset: 0, easing: "cubic-bezier(.2,.8,.3,1)" },
      { transform: "none", offset: 0.19 },
      { transform: "none", offset: 0.79, easing: "cubic-bezier(.6,0,.85,.5)" },
      { transform: up, offset: 1 },
    ],
    { easing: "linear", duration: 1080, fill: "both" },
  );
}

/** A moon wider than the page, the final score on it, and the shot that nobody
 * has hit all fall. */
function win(k: Tools) {
  const { width: W, height: H, wide } = k;
  const page = night(k);
  const w = wide ? corner(k, 0.13, 0.5, 0.68) : corner(k, 0.11, 0.5, 0.68);
  const moon = wide
    ? { x: W * 0.46, y: H * 0.62, r: H * 0.58 }
    : { x: W * 0.5, y: H * 0.62, r: W * 0.66 };
  const score = k.final.match(/\d{1,2}\D+\d{1,2}/)?.[0] ?? "";
  const size = Math.min(
    moon.r * ([1.02, 0.78, 0.64][score.length - 3] ?? 0.64),
    W * 0.65,
  );
  const low = H - moon.y + moon.r + 20;
  wipe(k, page, [0, 0], [0, 1], {
    duration: 240,
    easing: k.settle,
    fill: "both",
  });
  const sky = layer(k, page);
  const dark = lens(k, page, moon, [
    [0, low],
    [140, low, "cubic-bezier(.2,.75,.25,1)"],
    [760, 0],
    [1440, 0, "cubic-bezier(.6,0,.85,.5)"],
    [1780, -moon.y - moon.r - 30],
  ]);
  if (score)
    words(k, dark, [score], size, {
      x: moon.x - moon.r * (wide ? 0.08 : 0.03),
      y: moon.y + size * 0.36,
    });
  tear(k, sky, w, WEB, 1000);
  tear(k, dark, w, FIELD, 1000);
  frame(k, w, page);
  shoot(k, page, w, 770, 230);
  fall(k, page, w, 1000, k.working ? 14 : 34, 720);
  wipe(k, page, [0, 1], [0, -0.08], {
    duration: 300,
    delay: 1480,
    easing: "cubic-bezier(.5,0,.6,1)",
    fill: "forwards",
  });
}

/** The post crosses the page with the webs of the band behind it. */
function change(k: Tools) {
  const high = k.wide ? 92 : 56;
  const lean = k.height * 0.09;
  const long = k.height + 40;
  const cross = k.part({ position: "absolute", left: "0", top: "-20px" });
  k.part(
    {
      width: `${f(long)}px`,
      height: `${high}px`,
      background: "var(--th-edge) 0 0 / auto 100% repeat-x",
      transformOrigin: "0 0",
      transform: `translateY(${f(long)}px) rotate(-90deg)`,
    },
    cross,
  );
  const skew = `skewX(${f((Math.atan(k.tan) * 180) / PI)}deg)`;
  k.play(
    cross,
    [
      { transform: `translateX(${f(k.width + lean)}px) ${skew}` },
      { transform: `translateX(${f(-high - lean - 20)}px) ${skew}` },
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
  pose: { on: 1300, goal: 420, win: 960 },
};
