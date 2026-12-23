import type { Moves, Tools } from "../stage";

const BLUE = "#2b1fd1";
const PERI = "#b7b8ff";
const HIT = "#ff8a2b";
const SNOW = "#f7f8ff";
const SENTENCE = ["Bar down,", "on purpose"];
const DROP = "cubic-bezier(.6,0,.9,.6)";

const bright = () => document.documentElement.dataset.wornScheme === "light";
const px = (value: number) => `${value}px`;
const at = (x: number, y: number, size = 1) =>
  `translate(${x}px,${y}px) scale(${size})`;
type Point = readonly [x: number, y: number];

const disc = (x: number, y: number, r: number, fill: string) =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}"/>`;
const ring = (x: number, y: number, r: number, width: number, color: string) =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="none" stroke="${color}" stroke-width="${width}"/>`;
/** From the outside in; the first color is the middle. */
const target = (x: number, y: number, radii: number[], colors: string[]) =>
  radii
    .map((r, i) => disc(x, y, r, colors[i] ?? HIT))
    .reverse()
    .join("");

/** A drawing over a whole box, the page where none is given. */
function sheet(
  k: Tools,
  inner: string,
  inside?: Element,
  width = k.width,
  height = k.height,
) {
  const drawing = k.draw(
    `<svg width="${width}" height="${height}">${inner}</svg>`,
    inside,
  );
  drawing.style.inset = "0 auto auto 0";
  return drawing;
}
const shapes = (piece: Element, name: string) => [
  ...piece.querySelectorAll<SVGElement>(name),
];

/** Is there, and then is not. */
const gone = (k: Tools, piece: Element, delay: number) =>
  k.play(piece, [{ opacity: 1 }, { opacity: 0 }], {
    duration: 1,
    delay,
    fill: "forwards",
  });

const puck = (k: Tools, size: number) =>
  sheet(
    k,
    `<path d="M${-size} 0v${size * 0.5}a${size} ${size * 0.42} 0 0 0 ${size * 2} 0V0z"/><ellipse rx="${size}" ry="${size * 0.42}" fill="#8e8ff2"/>`,
    undefined,
    1,
    1,
  );

/** A shot: straight, and gone where it lands. */
function shoot(
  k: Tools,
  size: number,
  from: Point,
  to: Point,
  delay: number,
  duration = 120,
) {
  const piece = puck(k, size);
  k.play(
    piece,
    [{ transform: at(...from, 1.5) }, { transform: at(...to, 1) }],
    { duration, delay, easing: "cubic-bezier(.3,.2,.7,.9)" },
  );
  k.play(
    piece,
    [
      { opacity: 0 },
      { opacity: 1, offset: 0.01 },
      { opacity: 1, offset: 0.99 },
      { opacity: 0 },
    ],
    { duration: duration + 40, delay, easing: "linear" },
  );
}

/** The four corners of the net on this page, and how wide a ring is. */
function net(k: Tools) {
  const width =
    Math.min(k.width * 0.12, k.height * 0.075) * (k.wide ? 1.15 : 1);
  const across = k.width / 2 - width * 1.35;
  const up = k.height / 2 - width * 1.75;
  return {
    width,
    corners: CORNERS.map(([i, j]) => ({
      x: k.width / 2 + i * across,
      y: k.height / 2 + j * up,
      i,
      j,
    })),
  };
}
const CORNERS = [
  [-1, -1],
  [1, 1],
  [1, -1],
  [-1, 1],
] as const;

export const moves: Moves = {
  /* Rings close over the page from its four corners and the crossbar comes down
   * with the sentence on it. Four pucks, four corners: each target opens ring by
   * ring, the last one off the bar, and the rings go on until the page is bare. */
  on(k) {
    const { width: w, corners } = net(k);
    const light = bright();
    const quiet = light ? [PERI, "#c9caff"] : [BLUE, "#3f35e4"];
    const loud = [HIT, SNOW, HIT];
    const cx = k.width / 2;
    const cy = k.height / 2;
    const count = Math.ceil(Math.hypot(cx, cy) / w) + 1;
    const hits = [700, 830, 960, 1150];
    corners.forEach(({ x, y, i, j }, corner) => {
      const left = i < 0 ? 0 : cx;
      const top = j < 0 ? 0 : cy;
      const quarter = k.part({
        left: px(left),
        top: px(top),
        width: px(cx + 0.5),
        height: px(cy + 0.5),
        overflow: "hidden",
      });
      const [mx, my] = [x - left, y - top];
      const rings = Array.from({ length: count }, (_, q) => {
        const color = (q < 3 ? loud[q] : quiet[q % 2]) ?? HIT;
        return q
          ? ring(mx, my, w * (q + 0.1), w + 1.5, color)
          : disc(mx, my, w * 0.61, color);
      });
      const drawn = shapes(
        sheet(
          k,
          disc(mx, my, w * 2.75, light ? BLUE : "#0c0740") +
            rings.reverse().join(""),
          quarter,
          cx,
          cy,
        ),
        "circle",
      );
      k.play(
        quarter,
        [
          { clipPath: `circle(0px at ${mx}px ${my}px)` },
          { clipPath: `circle(${count * w}px at ${mx}px ${my}px)` },
        ],
        { duration: 380, easing: "cubic-bezier(.45,.1,.6,1)" },
      );
      const [hole, ...outer] = drawn;
      if (hole) gone(k, hole, 1540);
      outer.reverse().forEach((piece, q) => {
        gone(
          k,
          piece,
          q < 3 ? (hits[corner] ?? 0) + q * 55 : 1560 + ((q - 3) * 330) / count,
        );
      });
    });

    const height = k.wide
      ? Math.min(k.height * 0.24, k.width * 0.15)
      : k.width * 0.5;
    const lean = (k.width * k.tan) / 2;
    const top = cy - height / 2;
    const off = top + height + lean + 40;
    const bar = k.part({ inset: "0" });
    const band = (more: number, color: string) =>
      `<path fill="${color}" d="M-2 ${top + lean - more}L${k.width + 2} ${top - lean - more}v${height + more * 2}L-2 ${top + lean + height + more}z"/>`;
    sheet(k, band(10, SNOW) + band(0, HIT), bar);
    const word = k.part(
      {
        left: "50%",
        top: "50%",
        width: "max-content",
        font: "normal 900 100px/.86 var(--heading)",
        fontStretch: "62%",
        whiteSpace: "pre",
        textAlign: "center",
        color: "#0c0740",
        transform: "translate(-50%,-47%) skewY(var(--cut))",
      },
      bar,
    );
    word.textContent = SENTENCE.join(k.wide ? " " : "\n");
    word.style.fontSize = px(
      100 *
        Math.min(
          (k.width * 0.86) / word.offsetWidth,
          (height * 0.8) / word.offsetHeight,
        ),
    );
    k.play(
      bar,
      [
        {
          transform: `translateY(${-off}px)`,
          easing: "cubic-bezier(.5,0,.9,.6)",
        },
        { transform: "none", offset: 0.62, easing: "ease-out" },
        {
          transform: `translateY(${-height * 0.07}px)`,
          offset: 0.8,
          easing: "ease-in",
        },
        { transform: "none" },
      ],
      { delay: 330, easing: "linear", fill: "backwards" },
    );
    k.play(
      bar,
      [
        { transform: "none" },
        { transform: "translateY(-9px)" },
        { transform: "translateY(3px)" },
        { transform: "none" },
      ],
      { duration: 150, delay: 1060, easing: "linear", fill: "none" },
    );
    k.play(
      bar,
      [{ transform: "none" }, { transform: `translateY(${off}px)` }],
      { delay: 1660, easing: DROP, fill: "forwards" },
    );

    const size = w * 0.6;
    const start: Point = [cx, k.height + size * 2];
    const post: Point = [
      cx + k.width * 0.1,
      top + height - k.width * 0.1 * k.tan + size,
    ];
    corners.forEach(({ x, y }, corner) => {
      if (corner < 3) shoot(k, size, start, [x, y], (hits[corner] ?? 0) - 120);
      else {
        shoot(k, size, start, post, 970, 90);
        shoot(k, size, post, [x, y], 1060, 90);
      }
    });
  },
  /* A target opens on the edge of the answer, ring by ring, and pucks leave it
   * for the corners. */
  in(k) {
    const count = k.working ? 2 : 4;
    const x = k.from.x + k.from.width / 2;
    const y = k.from.y + 1;
    const width = k.wide ? 25 : 20;
    const colors = bright() ? [BLUE, SNOW, HIT, BLUE] : [HIT, SNOW, HIT, SNOW];
    const arcs = sheet(
      k,
      Array.from({ length: count }, (_, q) => {
        const r = width * (q + 0.62);
        return `<path fill="none" stroke="${colors[q]}" stroke-width="${width + 0.6}" d="M${x - r} ${y + r * k.tan}A${r} ${r} 0 0 1 ${x + r} ${y - r * k.tan}"/>`;
      }).join(""),
    );
    shapes(arcs, "path").forEach((arc, q) => {
      arc.style.transformOrigin = `${x}px ${y}px`;
      k.play(arc, [{ transform: "scale(0)" }, { transform: "scale(1)" }], {
        duration: 200,
        delay: q * 45,
        easing: k.settle,
      });
      gone(k, arc, 470 + q * 70);
    });
    const far = k.wide ? 330 : 190;
    for (let i = 0; i < count; i++) {
      const piece = puck(k, k.wide ? 18 : 15);
      const side = i % 2 ? 1 : -1;
      const high = i < 2;
      const land = at(
        x + side * far * (high ? 0.72 : 1),
        y - far * (high ? 0.95 : 0.42) - side * far * k.tan,
        1.1,
      );
      const delay = 430 + i * 20;
      k.play(piece, [{ opacity: 0 }, { opacity: 1 }], { duration: 1, delay });
      k.play(
        piece,
        [
          { transform: at(x, y - width, 0.4), opacity: 1 },
          { transform: land, opacity: 1, offset: 0.96 },
          { transform: land, opacity: 0 },
        ],
        {
          duration: 390,
          delay,
          easing: "cubic-bezier(.2,.5,.6,1)",
          fill: "forwards",
        },
      );
    }
  },
  /* One shot, up along the cut into the top corner. The rings of that target run
   * over the whole page. */
  goal(k) {
    const w = net(k).width;
    const x = k.width - w * 1.3;
    const y = Math.max(w * 1.7, k.height * 0.16);
    const count = k.working ? 2 : 5;
    const colors = bright()
      ? [BLUE, SNOW, HIT, SNOW, HIT]
      : [PERI, HIT, SNOW, HIT, SNOW];
    const whole = sheet(
      k,
      target(x, y, [w * 0.6, w * 1.6, w * 2.6], [HIT, SNOW, HIT]),
    );
    whole.style.transformOrigin = `${x}px ${y}px`;
    k.play(whole, [{ transform: "scale(0)" }, { transform: "scale(1)" }], {
      duration: 170,
      easing: k.settle,
    });
    gone(k, whole, 290);
    shoot(k, w * 0.5, [-w, k.height * 0.8], [x, y], 130, 160);
    const open = 100 - count * 11;
    const far = Math.hypot(k.width, k.height) * 1.1;
    const [wave] = shapes(
      sheet(
        k,
        `<g>${Array.from({ length: count }, (_, i) => ring(0, 0, 100 - (i + 0.5) * 11, 11.3, colors[i] ?? HIT)).join("")}</g>`,
      ),
      "g",
    );
    if (wave)
      k.play(
        wave,
        [{ transform: at(x, y, 0) }, { transform: at(x, y, far / open) }],
        { duration: 640, delay: 290, easing: "cubic-bezier(.5,.05,.8,.75)" },
      );
  },
  /* The whole net: four targets as large as the page allows, four shots, and all
   * four break along their rings and come down. */
  win(k) {
    const radius = Math.min(k.width, k.height) * 0.365;
    const rings = k.working ? 2 : 3;
    const unit = radius / (rings + 0.6);
    const across = k.width / 2 - radius * (k.wide ? 0.7 : 0.36);
    const up = k.height / 2 - radius * (k.wide ? 0.36 : 0.7);
    const hits = [360, 480, 600, 760];
    const color = (q: number) => (q ? ((rings - q) % 2 ? SNOW : HIT) : BLUE);
    const middles = CORNERS.map(([i, j]): Point => [
      k.width / 2 + i * across,
      k.height / 2 + j * up,
    ]);
    middles.forEach(([x, y], corner) => {
      const hit = hits[corner] ?? 0;
      const whole = sheet(
        k,
        Array.from({ length: rings + 1 }, (_, q) =>
          disc(x, y, unit * (q + 0.6), color(q)),
        )
          .reverse()
          .join(""),
      );
      shapes(whole, "circle").forEach((piece, q) => {
        piece.style.transformOrigin = `${x}px ${y}px`;
        k.play(piece, [{ transform: "scale(0)" }, { transform: "scale(1)" }], {
          duration: 230,
          delay: q * 30 + corner * 20,
          easing: k.settle,
        });
      });
      gone(k, whole, hit);
      const bits = Array.from({ length: rings * 3 }, (_, q) => {
        const g = Math.floor(q / 3) + 1;
        const r = unit * (g + 0.1);
        const from = (q % 3) * 120 + g * 37 + corner * 20;
        const on = (degrees: number) => {
          const angle = (degrees * Math.PI) / 180;
          return [Math.cos(angle), Math.sin(angle)] as const;
        };
        const point = (degrees: number) => {
          const [cos, sin] = on(degrees);
          return `${x + r * cos} ${y + r * sin}`;
        };
        const [cos, sin] = on(from + 60);
        const d = `M${point(from)}A${r} ${r} 0 0 1 ${point(from + 120.4)}`;
        return { g, r, cos, sin, d };
      });
      const broken = shapes(
        sheet(
          k,
          bits
            .map(
              ({ g, d }) =>
                `<path fill="none" stroke="${color(g)}" stroke-width="${unit + 0.8}" d="${d}"/>`,
            )
            .join(""),
        ),
        "path",
      );
      bits.forEach(({ g, r, cos, sin }, q) => {
        const piece = broken[q];
        if (!piece) return;
        piece.style.transformOrigin = `${x + r * cos}px ${y + r * sin}px`;
        const [dx, dy] = [cos * unit * 0.75, sin * unit * 0.75];
        const spin = (q % 2 ? 1 : -1) * (14 + q * 3);
        const delay = hit + (g - 1) * 35;
        k.play(piece, [{ opacity: 0 }, { opacity: 1 }], {
          duration: 1,
          delay: hit,
        });
        k.play(
          piece,
          [
            { transform: "none", easing: "cubic-bezier(.1,.6,.4,1)" },
            {
              transform: `translate(${dx}px,${dy}px) rotate(${spin * 0.4}deg)`,
              offset: 0.36,
              easing: "cubic-bezier(.5,0,.9,.7)",
            },
            {
              transform: `translate(${dx * 1.7}px,${k.height - y + radius * 1.7}px) rotate(${spin * 2}deg)`,
            },
          ],
          {
            duration: 1760 - delay - (y > k.height / 2 ? 160 : 0),
            delay,
            easing: "linear",
          },
        );
      });
    });
    middles.forEach((middle, corner) => {
      shoot(
        k,
        unit * 0.62,
        [k.width / 2, k.height + unit],
        middle,
        (hits[corner] ?? 0) - 130,
        130,
      );
    });
  },
  /* A post rides the front of the cut with half targets on it. */
  change(k) {
    const size = k.wide ? 1.6 : 1;
    const lean = k.height * k.tan;
    const post = 16 * size;
    const radius = 46 * size;
    const count = Math.max(4, Math.round(k.height / (radius * 2.7)));
    const wide = post + radius;
    const halves = Array.from({ length: count }, (_, i) => {
      const y = ((i + 0.5) * k.height) / count;
      return target(
        lean * (1 - y / k.height) + post,
        y,
        [radius * 0.34, radius * 0.67, radius],
        i % 2 ? [HIT, SNOW, HIT] : [SNOW, HIT, SNOW],
      );
    }).join("");
    const front = sheet(
      k,
      `<clipPath id="as-post"><path d="M${lean} 0h999v${k.height}H0z"/></clipPath><g clip-path="url(#as-post)">${halves}</g><path fill="${PERI}" d="M${lean} 0h${post}L${post} ${k.height}H0z"/>`,
      undefined,
      wide + lean,
    );
    k.play(
      front,
      [
        { transform: `translateX(${k.width}px)` },
        { transform: `translateX(${-wide - lean}px)` },
      ],
      { easing: "cubic-bezier(.35,.2,.3,1)" },
    );
  },
  pose: { on: 1100, goal: 560, win: 585 },
};
