import type { Moves, Tools } from "../stage";

/* St. Patrick's Day: one clover. A clover folds its leaves along the vein at
 * night, so every leaf turns open from the stem that way. Three leaves, never
 * four, until a goal or a win. */
const OPEN = "cubic-bezier(.3,.7,.2,1.18)";
const SHUT = "cubic-bezier(.6,0,.9,.4)";
const THREE = [0, 120, 240] as const;
/** Where the three make room, and the fourth opens between the first two. */
const ROOM = [-45, 135, 225] as const;
const FOURTH = 45;

const bright = () => document.documentElement.dataset.wornScheme === "light";
const f = (value: number) => Math.round(value * 100) / 100;
const px = (value: number) => `${f(value)}px`;

/** `rim` parts a leaf from what is under it, `fourth` is the lucky one's green. */
type Tones = { leaf: string; rim: string; fourth: string };
const loud = (): Tones =>
  bright()
    ? { leaf: "#4f8f06", rim: "#173c02", fourth: "#2a5c00" }
    : { leaf: "#b4de2e", rim: "#0c2400", fourth: "#f1ff9e" };
const field = () => (bright() ? "#d9f966" : "#173c02");

/* A leaf is a heart: two circles and their two tangents, one unit long. */
const HX = 0.3;
const HY = 0.67;
const HR = 0.305;
const FAR = Math.hypot(HX, HY);
const SIDE = Math.sqrt(FAR * FAR - HR * HR);
const ANGLE = Math.atan(HX / HY) + Math.asin(HR / FAR);
const TX = SIDE * Math.sin(ANGLE);
const TY = SIDE * Math.cos(ANGLE);
const DIP = HY + Math.sqrt(HR * HR - HX * HX);

const heart = (r: number) =>
  `M0 0L${f(-TX * r)} ${f(-TY * r)}A${f(HR * r)} ${f(HR * r)} 0 0 1 0 ${f(-DIP * r)}A${f(HR * r)} ${f(HR * r)} 0 0 1 ${f(TX * r)} ${f(-TY * r)}z`;
const leaf = (r: number, fill: string, rim: string) =>
  `<path fill="${fill}" stroke="${rim}" stroke-width="${f(Math.max(2, r * 0.018))}" d="${heart(r)}"/>`;
const stem = (r: number, fill: string) =>
  `<path fill="${fill}" d="M${f(-r * 0.045)} 0Q${f(-r * 0.045)} ${f(r * 0.63)} ${f(-r * 0.24)} ${f(r * 1.05)}L${f(-r * 0.12)} ${f(r * 1.11)}Q${f(r * 0.05)} ${f(r * 0.63)} ${f(r * 0.045)} 0z"/>`;
const svg = (w: number, h: number, inner: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${f(w)}" height="${f(h)}" viewBox="0 0 ${f(w)} ${f(h)}">${inner}</svg>`;

/** A piece as large as the page, so that a cut measures the page. */
const board = (k: Tools, background = "none", inside?: Element) =>
  k.part(
    {
      left: "0",
      top: "0",
      width: px(k.width),
      height: px(k.height),
      background,
    },
    inside,
  );

/** Clover laid leaf over leaf: light ones upright, dark ones upside down. */
function weave(long: number, h: number) {
  const [a, b, vein, dim, rim] = bright()
    ? ["#6da30a", "#346a03", "#f6ffd6", "#b7e047", "#173c02"]
    : ["#8dbd12", "#467c05", "#f0ffc4", "#b7e047", "#0c2400"];
  const r = h * 0.82;
  const p = h * 0.74;
  const one = (turn: number, fill: string, line: string) =>
    `<g transform="rotate(${turn})">${`<path fill="${fill}" stroke="${rim}" stroke-width="${f(h * 0.045)}" d="${heart(r)}"/>`}<path fill="${line}" d="M${f(-r * 0.034)} 0L0 ${f(-r * 0.64)}L${f(r * 0.034)} 0z"/></g>`;
  const at = (x: number, y: number, inner: string) =>
    `<g transform="translate(${f(x)} ${f(y)})">${inner}</g>`;
  let [under, between, over] = ["", "", ""];
  for (let i = -1; i < long / p / 2 + 1; i++) {
    const x = i * 2 * p;
    const dark = (turns: number[]) =>
      at(x + p, h * 0.32, turns.map((t) => one(t, b, dim)).join(""));
    under += dark([180, 60, -60]);
    between += at(
      x,
      h * 0.68,
      [120, -120, 0].map((t) => one(t, a, vein)).join(""),
    );
    over += dark([-60]);
  }
  return under + between + over;
}

type Clover = { x: number; y: number; r: number };
type Times = {
  open: readonly [number, number, number];
  each: number;
  end: number;
  four?: { at: number; long: number };
  shut?: number;
};

/** The living clover. */
function grow(k: Tools, inside: Element, o: Clover, c: Tones, t: Times) {
  const place = `translate(${px(o.x)},${px(o.y)}) rotate(-9deg)`;
  const end = t.shut ? t.shut + 170 : t.end;
  const n = (ms: number) => Math.min(1, ms / end);
  const foot = board(k, "none", inside);
  const drawn = k.draw(
    svg(k.width, k.height, `<g>${stem(o.r, c.leaf)}</g>`),
    foot,
  );
  (drawn.firstElementChild as SVGElement).style.transform = place;
  const bare = "inset(0 0 0 0)";
  k.play(
    foot,
    [
      { clipPath: `inset(${px(k.height)} 0 0 0)` },
      { clipPath: bare, offset: n(170) },
      { clipPath: bare, offset: n(t.shut ?? end) },
      {
        clipPath: t.shut ? `inset(0 0 ${px(k.height - o.y)} 0)` : bare,
      },
    ],
    { duration: end, easing: "linear" },
  );
  const turned = (angle: number, x: number, y: number) =>
    `${place} rotate(${angle}deg) scale(${x},${y})`;
  const one = (
    from: number,
    to: number,
    last: number,
    begin: number,
    long: number,
    fill: string,
  ) => {
    const sheet = k.draw(
      svg(k.width, k.height, `<g>${leaf(o.r, fill, c.rim)}</g>`),
      board(k, "none", inside),
    );
    // Four leaves are narrower than three.
    const narrow = t.four ? 0.76 : 1;
    const wide = from === -FOURTH ? narrow : 1;
    const frames: Keyframe[] = [
      {
        transform: turned(from, 0.03, 0.2),
        opacity: 0,
        offset: 0,
        easing: "step-end",
      },
      {
        transform: turned(from, 0.03, 0.2),
        opacity: 1,
        offset: n(begin),
        easing: OPEN,
      },
      { transform: turned(to, wide, 1), opacity: 1, offset: n(begin + long) },
    ];
    if (t.four && last !== to)
      frames.push(
        {
          transform: turned(to, 1, 1),
          opacity: 1,
          offset: n(t.four.at),
          easing: OPEN,
        },
        {
          transform: turned(last, narrow, 1),
          opacity: 1,
          offset: n(t.four.at + t.four.long),
        },
      );
    if (t.shut)
      frames.push(
        {
          transform: turned(last, narrow, 1),
          opacity: 1,
          offset: n(t.shut),
          easing: SHUT,
        },
        {
          transform: turned(last, 0.02, 1),
          opacity: 1,
          offset: n(t.shut + 160),
          easing: "step-end",
        },
        { transform: turned(last, 0.02, 1), opacity: 0, offset: 1 },
      );
    else
      frames.push({
        transform: turned(last, narrow, 1),
        opacity: 1,
        offset: 1,
      });
    k.play(sheet.firstElementChild as SVGElement, frames, {
      duration: end,
      easing: "linear",
    });
  };
  THREE.forEach((a, i) => {
    one(
      i ? a - 100 : a - 40,
      a,
      t.four ? (ROOM[i] ?? a) : a,
      t.open[i] ?? 0,
      t.each,
      c.leaf,
    );
  });
  if (t.four) one(-FOURTH, FOURTH, FOURTH, t.four.at, t.four.long, c.fourth);
}

/** The page is covered from its foot along the cut, and uncovered upward. */
const rise = (k: Tools) => k.width * k.tan;
const cut = (k: Tools, from: number, to: number) => {
  const y = (v: number) => v * (k.height + rise(k));
  return `polygon(0 ${px(y(from))},100% ${px(y(from) - rise(k))},100% ${px(y(to) - rise(k))},0 ${px(y(to))})`;
};
function cover(k: Tools, long: number, leave: number, away: number) {
  const whole = board(k);
  const page = board(k, field(), whole);
  k.play(page, [{ clipPath: cut(k, 1, 1) }, { clipPath: cut(k, 0, 1) }], {
    duration: long,
    easing: k.settle,
  });
  k.play(
    whole,
    [
      {
        clipPath: `polygon(0 0,100% 0,100% ${px(k.height)},0 ${px(k.height + rise(k))})`,
      },
      { clipPath: `polygon(0 0,100% 0,100% ${px(-rise(k))},0 0)` },
    ],
    {
      duration: away,
      delay: leave,
      easing: "cubic-bezier(.5,0,.6,1)",
      fill: "forwards",
    },
  );
  return whole;
}

/** The leaves turn open from the stem, wider than the screen, and the sentence
 * is wiped in over them. */
function on(k: Tools) {
  const page = cover(k, 340, 1560, 400);
  const o = k.wide
    ? {
        x: k.width * 0.58,
        y: k.height * 0.56,
        r: Math.max(k.width * 0.54, k.height * 0.7),
      }
    : { x: k.width * 0.52, y: k.height * 0.4, r: k.width * 0.78 };
  const under = bright() ? "#4f8f06" : "#4a8a00";
  grow(
    k,
    page,
    o,
    { leaf: under, rim: field(), fourth: under },
    {
      open: [130, 260, 390],
      each: 300,
      end: 700,
    },
  );
  const size = k.wide
    ? Math.min(k.width * 0.23, k.height * 0.4)
    : k.width * 0.3;
  const x = k.width * (k.wide ? 0.06 : 0.05);
  const y = k.height * (k.wide ? 0.52 : 0.43);
  const lean = f((-Math.atan(k.tan) * 180) / Math.PI);
  const words = board(k, "none", page);
  const drawing = k.draw(
    svg(
      k.width,
      k.height,
      `<g fill="${bright() ? "#000" : "#f7ffe2"}" stroke="${field()}" stroke-width="${f(size * 0.1)}" stroke-linejoin="round" paint-order="stroke" transform="translate(${f(x)} ${f(y)}) skewY(${lean})"><text>Went in</text><text y="${f(size * 0.86)}">off me</text></g>`,
    ),
    words,
  );
  Object.assign(drawing.style, {
    font: `900 ${px(size)}/1 var(--heading)`,
    fontStretch: "62%",
  });
  k.play(
    words,
    [{ clipPath: cut(k, 0.02, 0.02) }, { clipPath: cut(k, 0.02, 1.1) }],
    { duration: 300, delay: 530, easing: k.settle },
  );
}

/** Three clovers of the band open along the answer and fold again. */
function comeIn(k: Tools) {
  const [a, b, vein, dim, rim] = bright()
    ? ["#6da30a", "#346a03", "#f6ffd6", "#b7e047", "#173c02"]
    : ["#8dbd12", "#467c05", "#f0ffc4", "#b7e047", "#0c2400"];
  const n = k.working ? 1 : 3;
  const r = (k.from.width || 120) / 4.4;
  const side = r * 2.2;
  for (let i = 0; i < n; i++) {
    const down = i % 2;
    const x = k.from.x + r * (0.95 + i * 0.9);
    const y = k.from.y - r * (down ? 1 : 0.62) - (x - k.from.x) * k.tan;
    THREE.forEach((turn, j) => {
      const piece = k.part({
        left: px(x - side / 2),
        top: px(y - side / 2),
        width: px(side),
        height: px(side),
        zIndex: down ? "0" : "1",
      });
      k.draw(
        svg(
          side,
          side,
          `<g transform="translate(${f(side / 2)} ${f(side / 2)})">${leaf(r, down ? b : a, rim)}<path fill="${down ? dim : vein}" d="M${f(-r * 0.034)} 0L0 ${f(-r * 0.64)}L${f(r * 0.034)} 0z"/></g>`,
        ),
        piece,
      );
      const angle = turn + down * 180 - 5;
      const to = (z: number, wide: number) =>
        `rotate(${z}deg) scale(${wide},1)`;
      k.play(
        piece,
        [
          { transform: to(angle - 95, 0.04), opacity: 0 },
          {
            transform: to(angle - 85, 0.1),
            opacity: 1,
            offset: 0.05,
            easing: OPEN,
          },
          { transform: to(angle, 1), opacity: 1, offset: 0.42 },
          {
            transform: to(angle, 1),
            opacity: 1,
            offset: 0.76,
            easing: SHUT,
          },
          { transform: to(angle, 0.02), opacity: 1 },
        ],
        { duration: 600, delay: i * 90 + j * 45, easing: "linear" },
      );
    });
  }
}

/** Three leaves, then the fourth; all fold along the vein. */
function goal(k: Tools) {
  const r = k.wide ? Math.min(k.width * 0.34, k.height * 0.56) : k.width * 0.66;
  const x = k.wide
    ? Math.min(k.width - r, Math.max(r, k.from.x + k.from.width * 0.6))
    : k.width * 0.5;
  const y = Math.min(
    k.height * 0.6,
    Math.max(k.height * 0.34, k.from.y + k.from.height / 2),
  );
  grow(k, board(k), { x, y, r }, loud(), {
    open: [60, 110, 160],
    each: 200,
    end: 1070,
    four: { at: 430, long: 260 },
    shut: 900,
  });
}

/** The same over the whole page, with a floor of clover. */
function win(k: Tools) {
  const page = cover(k, 240, 1510, 270);
  const r = k.wide ? k.height * 0.56 : k.width * 0.74;
  grow(k, page, { x: k.width / 2, y: k.height * 0.43, r }, loud(), {
    open: [70, 170, 270],
    each: 260,
    end: 940,
    four: { at: 640, long: 280 },
  });
  const h = k.wide ? 118 : 74;
  const rows = k.working ? 2 : 4;
  const long = k.width + h * 2;
  const lean = f(-Math.atan(k.tan));
  for (let i = 0; i < rows; i++) {
    const row = k.part({ left: "0", top: "0" }, page);
    k.draw(svg(long, h, weave(long, h)), row);
    const y = k.height - h * 0.62 * (rows - i) + rise(k) / 2 + h * 0.1;
    const at = (top: number) =>
      `translate(${px(i % 2 ? -h * 0.74 : -h * 1.48)},${px(top)}) skewY(${lean}rad)`;
    row.style.transformOrigin = "0 0";
    k.play(row, [{ transform: at(y + h * rows) }, { transform: at(y) }], {
      duration: 420,
      delay: 500 + (rows - i) * 60,
      easing: OPEN,
    });
  }
}

/** The woven band rides the front of the cut, as narrow as a strip of tape. */
function change(k: Tools) {
  const h = k.wide ? 46 : 28;
  const lean = k.height * 0.09;
  const long = k.height + 40;
  const band = k.part({
    left: "0",
    top: "-20px",
    width: px(h),
    height: px(long),
  });
  k.draw(
    svg(
      h,
      long,
      `<g transform="translate(${h} 0) rotate(90)">${weave(long + h, h)}</g>`,
    ),
    band,
  );
  const at = (x: number) => `translateX(${px(x)}) skewX(var(--cut))`;
  k.play(
    band,
    [{ transform: at(k.width + lean) }, { transform: at(-h - lean - 20) }],
    { duration: 300, easing: "cubic-bezier(.35,.2,.3,1)" },
  );
}

export const moves: Moves = {
  on,
  in: comeIn,
  goal,
  win,
  change,
  pose: { on: 1300, goal: 780, win: 1300 },
};
