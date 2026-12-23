import type { Moves, Tools } from "../stage";

/* Knitting. One stitch of every yarn, and what shows between two stitches. */
const Y = {
  s: ["#f3f7f8", "#bdd6ce"],
  r: ["#ef3e4f", "#b4243a"],
  p: ["#07463a", "#04332a"],
  g: ["#17a673", "#0f8359"],
  y: ["#ffe07a", "#e0bb50"],
  k: ["#052a23", "#0b4a3b"],
} as const;
type Yarn = keyof typeof Y;
/** The band along the foot: tree, stick, star, skate. theme.css draws the same
 * chart. */
const EDGE = [
  "s.s.s.s.s.s.s.s.s.s.s.s.s.s.s.s.s.s.s.s.s.s.s.s.",
  "ssssssssssssssssssssssssssssssssssssssssssssssss",
  "sssssgssssssssssssssppssssspssspsssssgggssssssss",
  "ssssgggsssssssssssssppsssssppsppsssssggggsssssss",
  "sssgggggsssssssssssppssssppppsppppsssggggsssssss",
  "ssssgggssssssssssssppssssspppspppssssggggsssssss",
  "sssgggggssssssssssppssssssssspsssssssggggggsssss",
  "ssgggggggsssssssssppsssssspppspppssssggggggggsss",
  "sssgggggsssssssssppssssssppppsppppsssgggggggggss",
  "sgggggggggssspppppsrrssssssppsppsssssspssssspsss",
  "ssssspssssssspppppsrrsssssspssspssssspppppppppss",
  "ssssssssssssssssssssssssssssssssssssssssssssssss",
];
const full = (stitch: string) => stitch.repeat(48 / stitch.length);
const f = (value: number) => Math.round(value * 100) / 100;
const bright = () => document.documentElement.dataset.wornScheme === "light";

type Tone = {
  g: Yarn;
  text: string;
  line: Yarn;
  two: Yarn;
  small: Yarn;
  score: Yarn;
};
const tone = (): Tone =>
  bright()
    ? { g: "y", text: "#000", line: "p", two: "g", small: "s", score: "k" }
    : { g: "p", text: "#f3f7f8", line: "y", two: "s", small: "g", score: "y" };

let ids = 0;
/** One stitch of every yarn asked for, as patterns of `stitch` pixels. */
function wool(stitch: number) {
  const id = `hd${ids++}`;
  const used = new Set<Yarn>();
  const fill = (yarn: Yarn) => {
    used.add(yarn);
    return `url(#${id}${yarn})`;
  };
  return {
    fill,
    defs: () =>
      `<defs>${[...used]
        .map(
          (yarn) =>
            `<pattern id="${id}${yarn}" width="${stitch}" height="${stitch}" patternUnits="userSpaceOnUse"><path fill="${Y[yarn][1]}" d="M0 0h${stitch}v${stitch}H0z"/><path fill="${Y[yarn][0]}" transform="scale(${stitch})" d="M.04 0 .48 .34V1L.04 .66zM.96 0 .52 .34V1L.96 .66z"/></pattern>`,
        )
        .join("")}</defs>`,
    /** Rows of letters to stitches: each yarn is one path. */
    chart: (rows: string[], wide: number, top: number) =>
      (Object.keys(Y) as Yarn[])
        .map((yarn) => {
          let d = "";
          rows.forEach((row, y) => {
            for (let at = 0; at < wide; at += row.length)
              for (const run of row.matchAll(new RegExp(`${yarn}+`, "g")))
                d += `M${(at + run.index) * stitch} ${top + y * stitch}h${run[0].length * stitch}v${stitch}h${-run[0].length * stitch}z`;
          });
          return d && `<path fill="${fill(yarn)}" d="${d}"/>`;
        })
        .join(""),
  };
}
/** Ribs of pitch `p`, running down. */
function rib(yarn: Yarn, p: number, down: boolean): [string, string] {
  const id = `hd${ids++}`;
  const c = f(p * 0.62);
  const a = f(p * 0.14);
  const b = f(p * 0.8);
  return [
    `url(#${id})`,
    `<pattern id="${id}" width="${c}" height="${f(p)}" patternUnits="userSpaceOnUse"${down ? ' patternTransform="matrix(0 1 1 0 0 0)"' : ""}><path fill="${Y[yarn][1]}" d="M0 0h${c}v${f(p)}H0z"/><path fill="${Y[yarn][0]}" d="M0 ${a}H${c}V${b}H0z"/><path stroke="${Y[yarn][1]}" stroke-width="${f(p * 0.07)}" d="M0 ${a}L${f(c * 0.55)} ${f((a + b) / 2)}L0 ${b}"/></pattern>`,
  ];
}

const block = (k: Tools, left: string, top: number) =>
  k.part({
    display: "block",
    left,
    top: `${top}px`,
    transformOrigin: "0 0",
    transform: "skewY(var(--cut))",
  });
const svg = (width: number, height: number, inner: string) =>
  `<svg width="${f(width)}" height="${f(height)}" viewBox="0 0 ${f(width)} ${f(height)}" fill="none">${inner}</svg>`;

/** The final score, as it stands in the big word. */
const score = () =>
  document
    .querySelector('.ui-stack__block[data-form="open"] .ui-poster__text')
    ?.textContent?.match(/(\d{1,2})\s*[–-]\s*(\d{1,2})/)
    ?.slice(1)
    .join("–") ?? "";
/* Sweater numbers in stitches, 6 by 12: which of the seven strokes. */
const STROKES = [
  "abcdef",
  "bc",
  "abged",
  "abgcd",
  "fgbc",
  "afgcd",
  "afgedc",
  "abc",
  "abcdefg",
  "abfgcd",
];
function digit(char: string) {
  const rows = (row: (y: number) => string) =>
    Array.from({ length: 12 }, (_, y) => row(y));
  if (char === "–") return rows((y) => (y === 5 || y === 6 ? "###" : "..."));
  if (char === "1")
    return rows((y) => (y > 9 ? "####" : y === 2 || y === 3 ? "###." : ".##."));
  const s = STROKES[Number(char)] ?? "";
  const has = (stroke: string) => s.includes(stroke);
  const on = (x: number, y: number) =>
    (has("a") && y < 2) ||
    (has("g") && (y === 5 || y === 6)) ||
    (has("d") && y > 9) ||
    (has("f") && x < 2 && y < 7) ||
    (has("b") && x > 3 && y < 7) ||
    (has("e") && x < 2 && y > 4) ||
    (has("c") && x > 3 && y > 4);
  const cut = (x: number, y: number) =>
    (x === 0 && y === 0 && has("f") && has("a")) ||
    (x === 5 && y === 0 && has("a")) ||
    (x === 0 && y === 11 && has("e")) ||
    (x === 5 && y === 11 && has("d"));
  return rows((y) =>
    Array.from({ length: 6 }, (_, x) =>
      on(x, y) && !cut(x, y) ? "#" : ".",
    ).join(""),
  );
}

export const moves: Moves = {
  /* You pull the sweater on: the hem comes over the page, the chest stands with
   * the sentence, and your head comes out at the collar. */
  on(k) {
    const t = tone();
    const lying = k.width > k.height;
    const c = Math.round(Math.max(k.width / (lying ? 96 : 36), k.height / 80));
    const lift = k.width * k.tan;
    const wide = Math.ceil(k.width / c / 48) * 48;
    const neck = Math.round((k.height * 0.4) / c) * c;
    const chest = Math.ceil((k.height + lift) / c) * c;
    const hem = 10 * c;
    const tall = neck + chest + hem;
    const w = wool(c);
    const size = lying
      ? Math.min(k.width * 0.16, k.height * 0.25)
      : Math.min(k.width * 0.285, k.height * 0.15);
    const mid = k.width / 2;
    const r = k.width * (lying ? 0.3 : 0.46);
    const dip = neck * 0.92;
    const col = 5 * c;
    const curve = (g: number) =>
      `M${mid - r - g} -4C${mid - r - g} ${dip * 0.72 + g} ${mid - r * 0.5} ${dip + g} ${mid} ${dip + g}S${mid + r + g} ${dip * 0.72 + g} ${mid + r + g} -4`;
    const low = neck + chest - 19 * c - (lying ? lift * 0.7 : 0);
    const [paint, def] = rib(t.line, c * 1.8, true);
    const drawn = `<path fill="${w.fill(t.g)}" d="${curve(col - 2)}V-4H${k.width}V${tall}H0V-4z"/>${w.chart([full(t.line), full("."), ...EDGE, full("."), full(t.line)], wide, low)}<path fill="${paint}" d="M0 ${tall - hem}h${k.width}v${hem}H0z"/><path fill="${w.fill("s")}" d="M0 ${tall - hem - c * 2}h${k.width}v${c * 2}H0z"/><path stroke="${Y[t.line][1]}" stroke-width="${col}" d="${curve(col / 2)}"/><path stroke="${Y[t.line][0]}" stroke-width="${col}" stroke-dasharray="${c * 1.15} ${c * 0.6}" d="${curve(col / 2)}"/><path stroke="${Y.s[0]}" stroke-width="${c * 0.8}" d="${curve(col + c * 0.4)}"/>`;
    const sweater = block(k, "0", lift - neck);
    k.draw(
      svg(k.width, tall, `${drawn}${w.defs()}<defs>${def}</defs>`),
      sweater,
    );
    const words = k.part(
      {
        display: "block",
        left: `${k.width * 0.05}px`,
        top: `${neck + 8 * c + (lying ? 0 : c)}px`,
        color: t.text,
        font: `normal 900 ${size}px/0.86 var(--heading)`,
        fontStretch: "62%",
        letterSpacing: "-.014em",
        whiteSpace: "nowrap",
      },
      sweater,
    );
    const lines = lying
      ? ["Hockey wore", "sweaters first"]
      : ["Hockey", "wore", "sweaters", "first"];
    lines.forEach((line, i) => {
      const b = k.part(
        { position: "static", display: "block", fontStyle: "normal" },
        words,
      );
      b.textContent = line;
      k.play(
        b,
        [
          { transform: "translateY(70%) scaleY(0)", opacity: 0 },
          { transform: "none", opacity: 1 },
        ],
        { duration: 300, delay: 420 + i * 70, easing: k.settle },
      );
    });
    const at = (y: number) => `translateY(${y}px) skewY(var(--cut))`;
    k.play(
      sweater,
      [
        {
          transform: at(-(tall - neck + lift)),
          easing: "cubic-bezier(.2,.75,.25,1)",
        },
        { transform: at(0), offset: 0.235 },
        {
          transform: at(0),
          offset: 0.7,
          easing: "cubic-bezier(.45,0,.75,.8)",
        },
        { transform: at(k.height + neck + 40) },
      ],
      { duration: 1960, easing: "linear" },
    );
  },
  /* The answer is stitched in: one row runs along its top, comes back along its
   * foot, and is pulled out the way it went in. */
  in(k) {
    const z = k.wide ? 16 : 14;
    const narrow = k.working || k.wide;
    const room = narrow ? k.from.width : k.width - k.from.x * 2;
    const n = Math.max(8, Math.floor(room / z));
    const yarns = (bright() ? "ppssggss" : "yyssggss")
      .repeat(Math.ceil(n / 8))
      .slice(0, n);
    const hidden = ["inset(0 100% 0 0)", "inset(0 0 0 100%)"];
    for (let row = 0; row < (k.working ? 1 : 2); row++) {
      const w = wool(z);
      const art = w.chart([yarns], n, 0);
      const piece = k.part({
        display: "block",
        left: `${k.from.x + (room - n * z) / 2}px`,
        top: `${row ? k.from.y + k.from.height - 2 : k.from.y - z + 2}px`,
      });
      k.draw(svg(n * z, z, art + w.defs()), piece);
      k.play(
        piece,
        [
          { clipPath: hidden[row], easing: `steps(${n})` },
          { clipPath: "inset(0)", offset: 0.38 },
          { clipPath: "inset(0)", offset: 0.66, easing: `steps(${n})` },
          { clipPath: hidden[1 - row] },
        ],
        { duration: 620, delay: row * 200, easing: "linear" },
      );
    }
  },
  /* The knitted band goes end to end up the cut, fringe last. */
  goal(k) {
    const c = Math.round(k.width / (k.wide ? 100 : 44));
    const w = wool(c);
    const wide = k.wide ? 96 : 48;
    const long = wide * c;
    const count = 15;
    const tall = count * c;
    const fringeLong = 7 * c;
    const y =
      Math.min(
        k.height * 0.7,
        Math.max(k.height * 0.26, k.from.y + k.from.height / 2),
      ) +
      (k.width / 2) * k.tan -
      tall / 2;
    let fringe = "";
    for (let i = 0; i < count; i++)
      fringe += `M0 ${f((i + 0.24) * c)}H${fringeLong + 1}v${f(c * 0.52)}H0zM${fringeLong + long - 1} ${f((i + 0.24) * c)}h${fringeLong + 1}v${f(c * 0.52)}h${-fringeLong - 1}z`;
    const rows = [
      full("y"),
      full("g"),
      ...EDGE.slice(1),
      full("s"),
      full("g"),
      full("y"),
    ].slice(0, count);
    const band = block(k, "0", y);
    k.draw(
      svg(
        long + fringeLong * 2,
        tall,
        `<path fill="${Y.y[0]}" d="${fringe}"/><g transform="translate(${fringeLong} 0)">${w.chart(rows, wide, 0)}</g>${w.defs()}`,
      ),
      band,
    );
    const at = (x: number) =>
      `translate(${f(x)}px,${f(-x * k.tan)}px) skewY(var(--cut))`;
    k.play(
      band,
      [
        {
          transform: at(-long - fringeLong * 2),
          easing: "cubic-bezier(.15,.65,.35,1)",
        },
        {
          transform: at((k.width - long) / 2 - fringeLong),
          offset: 0.48,
          easing: "cubic-bezier(.6,0,.85,.5)",
        },
        { transform: at(k.width + 20) },
      ],
      { duration: 1060, easing: "linear" },
    );
  },
  /* The page is knitted from the foot up, there and back, the final score in
   * it. Then somebody pulls the thread. */
  win(k) {
    if (!(k.width > 0 && k.height > 0)) return;
    const t = tone();
    const glyphs = [...score()].map(digit);
    const n = glyphs.length
      ? glyphs.reduce((sum, g) => sum + (g[0]?.length ?? 0) + 1, -1)
      : 0;
    const lift = k.width * k.tan;
    const c = Math.floor(
      Math.min(
        k.width / Math.max(n + 3, k.wide ? 42 : 21),
        k.height / (k.wide ? 26 : 36),
      ),
    );
    const R = Math.ceil((k.height + lift) / c) + 1;
    const wide = Math.ceil(Math.ceil(k.width / c) / 48) * 48;
    const mid = Math.floor(R * (k.wide ? 0.5 : 0.48)) - 6;
    const page = Array<string>(R).fill(full("."));
    const put = (at: number, rows: string[]) =>
      rows.forEach((row, i) => {
        if (page[at + i] !== undefined) page[at + i] = row;
      });
    const dots = [full(`${t.small}...`), full("."), full(`..${t.small}.`)];
    const up = [
      ...dots,
      full("."),
      ...EDGE,
      full("."),
      full(t.two),
      full("."),
      full(t.line),
    ];
    const down = [
      full(t.line),
      full("."),
      full(t.two),
      full("."),
      ...EDGE,
      full("."),
      ...dots,
    ];
    put(mid - 3 - up.length, up);
    put(mid + 15, down);
    for (let i = mid - 7 - up.length; i > -4; i -= 4) put(i, dots);
    for (let i = mid + 16 + down.length; i < R; i += 4) put(i, dots);
    const w = wool(c);
    let d = "";
    const centre = (k.width / c - n) / 2;
    let x = Math.floor(centre);
    if (centre - x >= 0.5) x += 1;
    for (const g of glyphs) {
      g.forEach((row, y) => {
        for (const run of row.matchAll(/#+/g))
          d += `M${(x + run.index) * c} ${(mid + 1 + y) * c}h${run[0].length * c}v${c}h${-run[0].length * c}z`;
      });
      x += (g[0]?.length ?? 0) + 1;
    }
    const tall = R * c;
    const cloth = block(k, "0", -c);
    k.draw(
      svg(
        k.width,
        tall,
        `<path fill="${w.fill(t.g)}" d="M0 0H${k.width}V${tall}H0z"/>${w.chart(page, wide, 0)}<path fill="${w.fill(t.score)}" d="${d}"/>${w.defs()}`,
      ),
      cloth,
    );
    /* A course is so many rows; its end runs right, then left. */
    const steps = (count: number, gone = false) => {
      const frames: Keyframe[] = [];
      const eased = (i: number) => 1 - (1 - i / count) ** 1.25;
      for (let i = 0; i < count; i++) {
        const a = f(
          gone ? (tall * i) / count : tall - Math.round((R * i) / count) * c,
        );
        const b = f(
          gone
            ? (tall * (i + 1)) / count
            : tall - Math.round((R * (i + 1)) / count) * c,
        );
        const right = i % 2 === 0;
        for (const e of [0, 1]) {
          const edge = right === !e ? 0 : k.width;
          const [l, r] = right ? [b, a] : [a, b];
          frames.push({
            clipPath: `polygon(0 ${tall}px,0 ${l}px,${edge}px ${l}px,${edge}px ${r}px,${k.width}px ${r}px,${k.width}px ${tall}px)`,
            offset: Math.min(1, gone ? (i + e) / count : eased(i + e)),
          });
        }
      }
      return frames;
    };
    k.play(cloth, steps(k.working ? 10 : 18), {
      duration: 900,
      easing: "linear",
    });
    k.play(cloth, steps(7, true), {
      duration: 330,
      delay: 1460,
      easing: "cubic-bezier(.4,0,.8,.7)",
      fill: "forwards",
    });
  },
  /* The cuff rides the front of the cut: ribs first, then the stripes. */
  change(k) {
    const t = tone();
    const c = k.wide ? 16 : 10;
    const tall = k.height + 60;
    const [paint, def] = rib(t.line, c * 1.7, false);
    const stripes: [number, Yarn][] = [
      [2, "s"],
      [1, "r"],
      [2, "s"],
      [2, "g"],
      [1, "s"],
    ];
    const wide = 12 * c;
    const lean = tall * k.tan;
    let x = 4 * c;
    const inner = `<defs>${def}</defs><path fill="${paint}" d="M0 0h${4 * c + 1}v${tall}H0z"/>${stripes
      .map(([count, yarn]) => {
        const path = `<path fill="${Y[yarn][0]}" d="M${x} 0h${count * c + 0.5}v${tall}h${-count * c - 0.5}z"/>`;
        x += count * c;
        return path;
      })
      .join("")}`;
    const front = k.part({ display: "block", left: "0", top: "-30px" });
    k.draw(svg(wide, tall, inner), front);
    k.play(
      front,
      [
        { transform: `translateX(${f(k.width + lean)}px) skewX(var(--cut))` },
        { transform: `translateX(${f(-wide - lean)}px) skewX(var(--cut))` },
      ],
      { duration: 300, easing: "cubic-bezier(.35,.2,.3,1)" },
    );
  },
  pose: { on: 1150, goal: 480, win: 1120 },
};
