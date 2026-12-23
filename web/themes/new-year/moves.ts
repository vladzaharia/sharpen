import type { Moves, Tools } from "../stage";

const BLACK = "#0b0a08";
const GOLD = "#ffcc00";
const PALE = "#fff0a6";
const SNOW = "#fff8dc";
const RAYS = 36;

const f = (v: number) => Math.round(v * 100) / 100;
/** a: degrees from twelve, clockwise. */
const at = (x: number, y: number, r: number, a: number) =>
  [
    f(x + r * Math.sin((a * Math.PI) / 180)),
    f(y - r * Math.cos((a * Math.PI) / 180)),
  ] as const;
const pt = (x: number, y: number, r: number, a: number) =>
  at(x, y, r, a)
    .map((v) => `${v}px`)
    .join(" ");
const wedge = (
  x: number,
  y: number,
  a: number,
  h0: number,
  h1: number,
  r0: number,
  r1: number,
) =>
  `M${at(x, y, r0, a - h0)}L${at(x, y, r1, a - h1)}L${at(x, y, r1, a + h1)}L${at(x, y, r0, a + h0)}z`;
/** A hand of the clock, its hub at 0 0. */
const hand = (r: number, long: number, wide: number) =>
  `M${f(-wide)} ${f(r * 0.14)}L${f(-wide * 1.35)} ${f(-long * 0.72)}L0 ${f(-long)}L${f(wide * 1.35)} ${f(-long * 0.72)}L${f(wide)} ${f(r * 0.14)}z`;

/** Gold rays on black, pale ones on gold. The dial is black in both. */
const look = (k: Tools) => {
  const light = document.documentElement.dataset.wornScheme === "light";
  return light
    ? { light, field: GOLD, ray: SNOW, line: BLACK }
    : { light, field: BLACK, ray: GOLD, line: GOLD };
};

/** A layer as big as the page. */
const box = (k: Tools, inside?: Element, background?: string) =>
  k.part(
    {
      left: "0",
      top: "0",
      width: `${k.width}px`,
      height: `${k.height}px`,
      ...(background && { background }),
    },
    inside,
  );
const svg = (k: Tools, inner: string, inside: Element) =>
  k.draw(
    `<svg width="${k.width}" height="${k.height}" viewBox="0 0 ${k.width} ${k.height}">${inner}</svg>`,
    inside,
  );
/** Every path turns about a point of the drawing. */
const paths = (drawing: SVGSVGElement, x: number, y: number) =>
  [...drawing.querySelectorAll("path")].map((path) => {
    path.style.transformOrigin = `${x}px ${y}px`;
    return path;
  });

const beams = (
  k: Tools,
  inside: Element,
  x: number,
  y: number,
  r: number,
  color: string,
  n: number,
) =>
  paths(
    svg(
      k,
      Array.from(
        { length: n },
        () =>
          `<path fill="${color}" d="${wedge(x, y, 0, 90 / n, 90 / n, r, Math.hypot(k.width, k.height) * 0.62)}"/>`,
      ).join(""),
      inside,
    ),
    x,
    y,
  );

const face = (k: Tools, inside: Element, x: number, y: number, r: number) => {
  const track = Array.from({ length: 60 }, (_, i) =>
    i % 5
      ? wedge(x, y, i * 6, 0.55, 0.55, r * 0.915, r * 0.965)
      : wedge(
          x,
          y,
          i * 6,
          i ? 0.7 : 1.1,
          i ? 1.7 : 2.9,
          r * (i ? 0.81 : 0.76),
          r * 0.965,
        ),
  ).join("");
  svg(
    k,
    `<circle cx="${x}" cy="${y}" r="${f(r * 1.035)}" fill="${BLACK}"/><circle cx="${x}" cy="${y}" r="${f(r)}" fill="none" stroke="${GOLD}" stroke-width="${f(Math.max(2, r * 0.022))}"/><path fill="${GOLD}" d="${track}"/>`,
    inside,
  );
};

const turn = (x: number, y: number, a: number) =>
  `translate(${f(x)}px,${f(y)}px) rotate(${f(a)}deg)`;
/** Both hands, hour first. */
const twoHands = (
  k: Tools,
  inside: Element,
  x: number,
  y: number,
  r: number,
) => {
  const found = paths(
    svg(
      k,
      `<g fill="${SNOW}"><path d="${hand(r, r * 0.52, r * 0.036)}"/><path d="${hand(r, r * 0.8, r * 0.026)}"/><circle cx="${x}" cy="${y}" r="${f(r * 0.062)}"/></g>`,
      inside,
    ),
    0,
    0,
  );
  return found as [SVGPathElement, SVGPathElement];
};

const turnOf = (i: number, n: number) => {
  const a = (i * 360) / n;
  return a > 180 ? a - 360 : a;
};
/** A hole with the outline of the sun. */
const hole = (x: number, y: number, r: number) =>
  `polygon(evenodd,-9px -9px,calc(100% + 9px) -9px,calc(100% + 9px) calc(100% + 9px),-9px calc(100% + 9px),-9px -9px,${Array.from(
    { length: 73 },
    (_, i) => pt(x, y, i % 2 ? r : r * 0.74, i * 5),
  ).join(",")},-9px -9px)`;
const sweep = (x: number, y: number, far: number, a: number) =>
  `polygon(${f(x)}px ${f(y)}px,${Array.from({ length: 25 }, (_, i) =>
    pt(x, y, far, (a * i) / 24),
  ).join(",")})`;

const clock = (k: Tools) => ({
  x: k.width / 2,
  y: k.height / 2,
  r: Math.min(k.width * 0.62, k.height * 0.43),
  far: Math.hypot(k.width, k.height) * 0.62,
});

export const moves: Moves = {
  /* The minute hand goes round once and midnight covers the page behind it; both
   * hands close on twelve; the rays open from there; the sun opens and the page
   * is dressed. */
  on(k) {
    const { field, ray, line, light } = look(k);
    const { x, y, r, far } = clock(k);
    const ROUND = 480;
    const OPEN = 560;
    const page = box(k);
    box(k, page, field);
    const rays = beams(k, box(k, page), x, y, r * 0.98, ray, RAYS);
    face(k, box(k, page), x, y, r);
    const lead = box(k);
    const [edge] = paths(
      svg(
        k,
        `<path fill="${light ? BLACK : line}" d="${wedge(0, 0, 0, 0.9, 0.9, r, far)}"/>`,
        lead,
      ),
      0,
      0,
    ) as [SVGPathElement];
    const hands = box(k);
    const [hour, minute] = twoHands(k, hands, x, y, r);
    const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) ** 2);
    const steps = Array.from({ length: 31 }, (_, i) => i / 30);
    const linear = { duration: ROUND, easing: "linear" };
    k.play(
      page,
      steps.map((t) => ({
        offset: t,
        clipPath: sweep(x, y, far * 1.5, 360 * ease(t)),
      })),
      { ...linear, fill: "backwards" },
    );
    const round = steps.map((t) => ({
      offset: t,
      transform: turn(x, y, 360 * ease(t)),
    }));
    k.play(minute, round, linear);
    k.play(edge, round, linear);
    k.play(lead, [{ opacity: 1 }, { opacity: 0 }], {
      duration: 1,
      delay: OPEN,
      fill: "forwards",
    });
    k.play(
      hour,
      [{ transform: turn(x, y, -30) }, { transform: turn(x, y, 0) }],
      linear,
    );
    rays.forEach((beam, i) => {
      k.play(beam, [{ opacity: 0 }, { opacity: 1 }], {
        duration: 1,
        delay: OPEN,
      });
      k.play(
        beam,
        [
          { transform: "rotate(0deg)" },
          { transform: `rotate(${turnOf(i, RAYS)}deg)` },
        ],
        { duration: 460, delay: OPEN, easing: "cubic-bezier(.3,.1,.15,1)" },
      );
    });
    k.play(
      hands,
      [
        { transform: "none", opacity: 1 },
        { transform: `translateY(${f(-r * 0.4)}px)`, opacity: 1, offset: 0.7 },
        { transform: `translateY(${f(-r * 0.62)}px)`, opacity: 0 },
      ],
      { duration: 200, delay: OPEN, easing: "ease-in", fill: "forwards" },
    );
    const words = k.part(
      {
        left: "0",
        top: "0",
        width: "100%",
        color: GOLD,
        font: `normal 900 100px/0.86 var(--heading)`,
        fontStretch: "62%",
        textTransform: "uppercase",
        whiteSpace: "nowrap",
        display: "grid",
        justifyItems: "center",
      },
      page,
    );
    const room = Math.min(k.width * 0.86, r * 1.5);
    const lines = ["Undefeated", "next year"].map((text) => {
      const span = k.part({ position: "static", fontStyle: "normal" }, words);
      span.textContent = text;
      return span;
    });
    for (const span of lines)
      span.style.fontSize = `${f((room / span.offsetWidth) * 100)}px`;
    words.style.top = `${f(y - words.offsetHeight / 2)}px`;
    lines.forEach((span, i) => {
      k.play(
        span,
        [
          {
            transform: "translateY(38%)",
            clipPath: "inset(-10% -5% 112% -5%)",
          },
          { transform: "none", clipPath: "inset(-10% -5% -22% -5%)" },
        ],
        { duration: 220, delay: 600 + i * 60, easing: k.settle },
      );
    });
    k.play(
      page,
      [{ clipPath: hole(x, y, 0) }, { clipPath: hole(x, y, far * 1.7) }],
      {
        duration: 380,
        delay: 1590,
        easing: "cubic-bezier(.5,0,.7,.4)",
        fill: "forwards",
      },
    );
  },
  /* A fan opens on the button's edge and its rays leave. */
  in(k) {
    const { light } = look(k);
    const n = k.working ? 5 : 9;
    const x = k.from.x + k.from.width / 2;
    const y = k.from.y + 1;
    const long = k.wide ? 124 : 96;
    const gap = k.working ? 32 : 19;
    const page = box(k);
    const rays = paths(
      svg(
        k,
        Array.from(
          { length: n },
          (_, i) =>
            `<path fill="${i % 2 ? (light ? BLACK : PALE) : light ? SNOW : GOLD}" d="${wedge(0, 0, 0, 3, 5.4, long * 0.3, long)}"/>`,
        ).join(""),
        page,
      ),
      0,
      0,
    );
    rays.forEach((ray, i) => {
      const a = (i - (n - 1) / 2) * gap;
      const to = (angle: number, out: number, scale: number) =>
        `translate(${f(x)}px,${f(y)}px) rotate(${f(angle - 5 * Math.sign(angle))}deg) translateY(${f(-out)}px) scaleY(${scale})`;
      k.play(
        ray,
        [
          { transform: to(0, 0, 0) },
          { transform: to(a, 0, 1), offset: 0.42 },
          {
            transform: to(a, 0, 1),
            offset: 0.62,
            easing: "cubic-bezier(.5,0,.9,.6)",
          },
          { transform: to(a, long * 1.15, 0) },
        ],
        { duration: 780, delay: Math.abs(i - (n - 1) / 2) * 16 },
      );
    });
  },
  /* One hand goes over the page, its rays behind it. */
  goal(k) {
    const { light } = look(k);
    const n = k.working ? 6 : 12;
    const x = k.width / 2;
    const y = k.height * 1.04;
    const far = Math.hypot(k.width / 2, k.height) * 1.12;
    const shapes = Array.from({ length: n }, (_, i) => {
      const fill = !i
        ? SNOW
        : light
          ? i % 2
            ? SNOW
            : BLACK
          : i % 2
            ? GOLD
            : PALE;
      const d = i
        ? wedge(0, 0, 0, 3.4 - i * 0.2, 3.4 - i * 0.2, 0, far)
        : `M-9 0L${f(-far * 0.016)} ${f(-far * 0.8)}L0 ${f(-far)}L${f(far * 0.016)} ${f(-far * 0.8)}L9 0z`;
      return `<path fill="${fill}" d="${d}"/>`;
    });
    // The hand is painted last, over its rays.
    const found = paths(
      svg(k, shapes.reverse().join(""), box(k)),
      0,
      0,
    ).reverse();
    found.forEach((ray, i) => {
      k.play(
        ray,
        [{ transform: turn(x, y, -100) }, { transform: turn(x, y, 100) }],
        {
          duration: 640,
          delay: i * (400 / n),
          easing: "cubic-bezier(.45,.05,.4,1)",
        },
      );
    });
  },
  /* Midnight over the whole page: the hand goes round, every ray opens, and then
   * the rays come down. */
  win(k) {
    const { field, ray } = look(k);
    const n = k.working ? 18 : RAYS;
    const { x, y, r, far } = clock(k);
    const page = box(k);
    box(k, page, field);
    face(k, box(k, page), x, y, r);
    const rays = beams(k, box(k), x, y, r * 1.03, ray, n);
    const hands = box(k);
    const [hour, minute] = twoHands(k, hands, x, y, r);
    const disc = (q: number) =>
      `polygon(${Array.from({ length: 36 }, (_, i) => pt(x, y, q, i * 10)).join(",")})`;
    k.play(page, [{ clipPath: disc(0) }, { clipPath: disc(far * 1.1) }], {
      duration: 300,
      easing: "cubic-bezier(.4,0,.6,1)",
      fill: "backwards",
    });
    k.play(hands, [{ opacity: 0 }, { opacity: 1 }], {
      duration: 1,
      delay: 90,
      fill: "backwards",
    });
    const around = {
      duration: 440,
      delay: 90,
      easing: "cubic-bezier(.4,0,.5,1)",
    };
    k.play(
      minute,
      [{ transform: turn(x, y, -360) }, { transform: turn(x, y, 0) }],
      around,
    );
    k.play(
      hour,
      [{ transform: turn(x, y, -30) }, { transform: turn(x, y, 0) }],
      around,
    );
    rays.forEach((beam, i) => {
      const a = turnOf(i, n);
      const low = (1 - Math.cos((a * Math.PI) / 180)) / 2;
      k.play(beam, [{ opacity: 0 }, { opacity: 1 }], {
        duration: 1,
        delay: 530,
      });
      k.play(
        beam,
        [{ transform: "rotate(0deg)" }, { transform: `rotate(${a}deg)` }],
        { duration: 420, delay: 530, easing: "cubic-bezier(.3,.1,.15,1)" },
      );
      k.play(
        beam,
        [
          { transform: `translateY(0px) rotate(${a}deg)` },
          {
            transform: `translateY(${f(k.height * 1.25)}px) rotate(${f(a + (i % 2 ? 9 : -9))}deg)`,
          },
        ],
        {
          duration: 430,
          delay: 1130 + (1 - low) * 190 + (i % 3) * 25,
          easing: "cubic-bezier(.5,0,.9,.7)",
          fill: "forwards",
        },
      );
    });
    for (const piece of [page, hands])
      k.play(
        piece,
        [{ clipPath: hole(x, y, 0) }, { clipPath: hole(x, y, far * 1.7) }],
        {
          duration: 420,
          delay: 1160,
          easing: "cubic-bezier(.5,0,.7,.4)",
          fill: "forwards",
        },
      );
  },
  /* Thick and thin lines ride the front of the cut. */
  change(k) {
    const s = k.wide ? 1.9 : 1;
    const lean = k.height * k.tan;
    let x = 0;
    const bars = (
      [
        [BLACK, 2],
        [GOLD, 20],
        [BLACK, 4],
        [PALE, 10],
        [BLACK, 4],
        [GOLD, 5],
        [BLACK, 4],
        [GOLD, 2],
        [BLACK, 2],
      ] as const
    )
      .map(([color, width]) => {
        const a = x * s;
        x += width;
        return `<path fill="${color}" d="M${f(lean + a)} 0h${f(width * s + 0.5)}L${f(a + width * s + 0.5)} ${k.height}H${f(a)}z"/>`;
      })
      .join("");
    const wide = x * s + lean;
    const front = k.draw(
      `<svg width="${f(wide)}" height="${k.height}">${bars}</svg>`,
    );
    front.style.inset = "0 auto auto 0";
    k.play(
      front,
      [
        { transform: `translateX(${k.width}px)` },
        { transform: `translateX(${f(-wide)}px)` },
      ],
      { duration: 300, easing: "cubic-bezier(.35,.2,.3,1)" },
    );
  },
  pose: { on: 1200, goal: 520, win: 1060 },
};
