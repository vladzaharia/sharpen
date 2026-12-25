import type { Moves, Tools } from "../stage";

const f = (value: number) => Math.round(value * 100) / 100;
const HALF =
  "M0 -2000L-332 -1348A65 65 0 0 1 -423 -1321L-750 -1510L-546 -458A65 65 0 0 1 -657 -401L-1080 -855L-1185 -608A65 65 0 0 1 -1258 -570L-1800 -685L-1614 -113A65 65 0 0 1 -1648 -34L-1860 65L-919 827A65 65 0 0 1 -899 900L-1015 1220L-156 1069A95 95 0 0 1 -45 1167L-90 2030L0 2030L9 2030L9 1000L-46 1000L-14 -1560L9 -1560L9 -2000zM-88.69 344.64L-1497.04 121.26L-1502.96 154.74L-103.31 427.36zM-76.82 -362.81L-892.43 -812.95L-907.57 -787.05L-115.18 -297.19zM-102.61 892.58L-862.61 1050.23L-857.39 1079.77L-89.39 967.42z";
const RIGHT =
  "M0 -2000L332 -1348A65 65 0 0 0 423 -1321L750 -1510L546 -458A65 65 0 0 0 657 -401L1080 -855L1185 -608A65 65 0 0 0 1258 -570L1800 -685L1614 -113A65 65 0 0 0 1648 -34L1860 65L919 827A65 65 0 0 0 899 900L1015 1220L156 1069A95 95 0 0 0 45 1167L90 2030L0 2030L-9 2030L-9 1000L46 1000L14 -1560L-9 -1560L-9 -2000zM88.69 344.64L1497.04 121.26L1502.96 154.74L103.31 427.36zM76.82 -362.81L892.43 -812.95L907.57 -787.05L115.18 -297.19zM102.61 892.58L862.61 1050.23L857.39 1079.77L89.39 967.42z";

const WHOLE =
  "M0 -2000L-332 -1348A65 65 0 0 1 -423 -1321L-750 -1510L-546 -458A65 65 0 0 1 -657 -401L-1080 -855L-1185 -608A65 65 0 0 1 -1258 -570L-1800 -685L-1614 -113A65 65 0 0 1 -1648 -34L-1860 65L-919 827A65 65 0 0 1 -899 900L-1015 1220L-156 1069A95 95 0 0 1 -45 1167L-90 2030L0 2030L90 2030L45 1167A95 95 0 0 1 156 1069L1015 1220L899 900A65 65 0 0 1 919 827L1860 65L1648 -34A65 65 0 0 1 1614 -113L1800 -685L1258 -570A65 65 0 0 1 1185 -608L1080 -855L657 -401A65 65 0 0 1 546 -458L750 -1510L423 -1321A65 65 0 0 1 332 -1348zM46 1000L14 -1560L-14 -1560L-46 1000zM-88.69 344.64L-1497.04 121.26L-1502.96 154.74L-103.31 427.36zM-76.82 -362.81L-892.43 -812.95L-907.57 -787.05L-115.18 -297.19zM-102.61 892.58L-862.61 1050.23L-857.39 1079.77L-89.39 967.42zM88.69 344.64L1497.04 121.26L1502.96 154.74L103.31 427.36zM76.82 -362.81L892.43 -812.95L907.57 -787.05L115.18 -297.19zM102.61 892.58L862.61 1050.23L857.39 1079.77L89.39 967.42z";

const bright = () => document.documentElement.dataset.wornScheme === "light";
const tone = () =>
  bright()
    ? { field: "#fff", red: "#d0111f", type: "#0a0a0b", bar: "#2b2d30" }
    : { field: "#2b2d30", red: "#f5222d", type: "#fff", bar: "#fff" };

type Spot = { x: number; y: number; s: number };
const spot = ({ width, height, wide }: Tools): Spot => ({
  x: width / 2,
  y: height * (wide ? 0.52 : 0.45),
  s: wide
    ? Math.min((height * 1.22) / 4030, (width * 0.8) / 3720)
    : (width * 1.6) / 3720,
});
const full = (tools: Tools, inner: string) =>
  `<svg width="${tools.width}" height="${tools.height}" viewBox="0 0 ${tools.width} ${tools.height}">${inner}</svg>`;
const layer = (tools: Tools) =>
  tools.part({ position: "absolute", inset: "0" });

/** Two halves come from each side along the cut, knock together and stand. */
function meet(tools: Tools, at: Spot, box: Element, total: number) {
  const t = tone();
  const far = tools.width * 1.05 + 40;
  for (const side of [-1, 1]) {
    const half = tools.part({ position: "absolute", inset: "0" }, box);
    // Each field reaches a pixel past the stem, so no hairline shows between them.
    const axis = (y: number) => f(at.x - side + (at.y - y) * tools.tan);
    const edge = side * tools.width * 3;
    tools.draw(
      full(
        tools,
        `<path fill="${t.field}" d="M${axis(-20)} -20L${axis(tools.height + 20)} ${tools.height + 20}H${edge}V-20z"/><path fill="${t.red}" fill-rule="evenodd" transform="translate(${f(at.x)} ${f(at.y)}) rotate(4) scale(${at.s})" d="${side < 0 ? HALF : RIGHT}"/>`,
      ),
      half,
    );
    const go = (d: number) =>
      `translate(${f(side * d)}px,${f(-side * d * tools.tan)}px)`;
    tools.play(
      half,
      [
        { transform: go(far), easing: "cubic-bezier(.45,0,.75,.75)" },
        { transform: go(0), offset: 0.68 },
        { transform: go(tools.width * 0.022), offset: 0.82 },
        { transform: go(0) },
      ],
      { duration: total, fill: "both" },
    );
  }
  // Once they have met, one whole leaf stands over them: the stem has no seam.
  const whole = tools.part({ position: "absolute", inset: "0" }, box);
  tools.draw(
    full(
      tools,
      `<path fill="${t.field}" d="M-20 -20H${tools.width + 20}V${tools.height + 20}H-20z"/><path fill="${t.red}" fill-rule="evenodd" transform="translate(${f(at.x)} ${f(at.y)}) rotate(4) scale(${at.s})" d="${WHOLE}"/>`,
    ),
    whole,
  );
  tools.play(whole, [{ opacity: 0 }, { opacity: 1 }], {
    duration: 1,
    delay: total,
    fill: "both",
  });
}

/** Big letters on the cut, in one color, with a rim of the field. */
function letters(
  tools: Tools,
  box: Element,
  lines: string[],
  size: number,
  at: Spot,
) {
  const t = tone();
  const y = at.y + at.s * 190;
  const piece = tools.part({ position: "absolute", inset: "0" }, box);
  const svg = tools.draw(
    full(
      tools,
      `<g transform="matrix(1 ${-tools.tan} 0 1 0 ${f(tools.tan * at.x)})" font-size="${f(size)}" font-weight="900" font-stretch="62%" text-anchor="middle" fill="${t.type}" stroke="${t.field}" stroke-width="${f(size * 0.13)}" stroke-linejoin="round" paint-order="stroke">${lines.map((_, i) => `<text x="${f(at.x)}" y="${f(y + i * size * 0.86)}"></text>`).join("")}</g>`,
    ),
    piece,
  );
  svg.style.fontFamily = "var(--heading)";
  svg.querySelectorAll("text").forEach((node, i) => {
    node.textContent = lines[i] ?? "";
  });
  return piece;
}

/** The bars along the front of a cut. */
function row(tools: Tools, parts: [number, string][], height: number) {
  const box = tools.part({ position: "absolute", left: "0", top: "0" });
  let x = 0;
  for (const [width, color] of parts) {
    tools.part(
      {
        position: "absolute",
        left: `${f(x)}px`,
        width: `${f(width)}px`,
        height: `${f(height)}px`,
        background: color,
      },
      box,
    );
    x += width + 5;
  }
  return { box, length: x };
}

export const moves: Moves = {
  /* One half of the leaf from each side; the sentence stands at the stem; then
     the page is let go from the top. */
  on(tools) {
    const at = spot(tools);
    const page = layer(tools);
    meet(tools, at, page, 560);
    const words = letters(
      tools,
      page,
      ["Sorry", "in advance"],
      Math.min(tools.width * 0.2, at.s * 620),
      at,
    );
    tools.play(words, [{ opacity: 0 }, { opacity: 1 }], {
      duration: 200,
      delay: 500,
      fill: "both",
    });
    const rise = tools.width * tools.tan;
    const line = (v: number) =>
      `polygon(0 ${f(v + rise)}px,100% ${f(v)}px,100% 200%,0 200%)`;
    tools.play(
      page,
      [{ clipPath: line(-rise - 2) }, { clipPath: line(tools.height + 2) }],
      { duration: 400, delay: 1560, fill: "forwards", easing: "ease-in" },
    );
  },
  /* The answer throws up a row of bars, each as wide as it likes. */
  in(tools) {
    const t = tone();
    const { from } = tools;
    const sizes = [26, 7, 44, 12, 20, 6, 34, 10].slice(
      0,
      tools.working ? 4 : 8,
    );
    const height = tools.wide ? 40 : 34;
    let x = from.x + 4;
    sizes.forEach((width, i) => {
      const piece = tools.part({
        position: "absolute",
        left: `${f(x)}px`,
        top: `${f(from.y - (x - from.x) * tools.tan - height)}px`,
        width: `${width}px`,
        height: `${height}px`,
        background: i === 2 || i === 5 ? t.red : t.bar,
      });
      x += width + 4;
      tools.play(
        piece,
        [
          { transform: `translateY(${height}px)`, opacity: 0 },
          { transform: "none", opacity: 1, offset: 0.4 },
          { transform: "translateY(-5px)", opacity: 1, offset: 0.7 },
          { transform: `translateY(-${height}px)`, opacity: 0 },
        ],
        { duration: 680, delay: i * 18, fill: "both", easing: tools.settle },
      );
    });
  },
  /* The bars go by as from a passing train, each row at its own speed. */
  goal(tools) {
    const t = tone();
    const z = tools.wide ? 1.7 : 1;
    const mid = tools.middle(0.45, 0.45);
    const rows: [number, number, number][] = [
      [-62, 14, 700],
      [-44, 92, 900],
      [52, 30, 760],
    ];
    rows.forEach(([offset, height, duration], j) => {
      const parts: [number, string][] = [34, 9, 58, 16, 90, 22, 12, 44].map(
        (width, i) => [
          width * z * (j === 1 ? 1.9 : 1.2),
          (i + j) % 2 ? "#fff" : t.red,
        ],
      );
      const { box, length } = row(tools, parts, height * z);
      const at = (d: number) =>
        `translate(${f(d)}px,${f(mid + offset * z - (d + length / 2 - tools.width / 2) * tools.tan)}px)`;
      tools.play(
        box,
        [{ transform: at(-length - 20) }, { transform: at(tools.width + 20) }],
        { duration, delay: j === 1 ? 0 : 150, fill: "both" },
      );
    });
  },
  /* The halves meet round the final score, the bars come down, and it opens. */
  win(tools) {
    const t = tone();
    const at = spot(tools);
    const page = layer(tools);
    meet(tools, at, page, 540);
    for (let i = 0, n = tools.working ? 14 : 28; i < n; i++) {
      const z = tools.wide ? 1.7 : 1;
      const height = (tools.wide ? 150 : 96) + (i % 4) * 34;
      const x = (((i * 61.8 + 9) % 100) / 100) * (tools.width + 60) - 30;
      const piece = tools.part(
        {
          position: "absolute",
          left: "0",
          top: "0",
          width: `${f(([34, 9, 58, 16, 22, 12, 44][i % 7] ?? 20) * z * 0.8)}px`,
          height: `${height}px`,
          background: i % 3 ? t.bar : t.red,
        },
        page,
      );
      tools.play(
        piece,
        [
          { transform: `translate(${f(x)}px,${-height - 60}px)` },
          {
            transform: `translate(${f(x - tools.height * tools.tan)}px,${tools.height + 60}px)`,
          },
        ],
        {
          duration: 700 + (i % 5) * 50,
          delay: 200 + ((i * 5) % 9) * 48,
          fill: "both",
        },
      );
    }
    const score = tools.final.match(/\d{1,2}\D+\d{1,2}/)?.[0];
    if (score) {
      const words = letters(tools, page, [score], at.s * 1300, at);
      tools.play(words, [{ opacity: 0 }, { opacity: 1 }], {
        duration: 240,
        delay: 520,
        fill: "both",
      });
    }
    tools.play(page, [{ opacity: 1 }, { opacity: 0 }], {
      duration: 260,
      delay: 1520,
      fill: "forwards",
    });
  },
  /* Three bars ride the front of the cut. */
  change(tools) {
    const t = tone();
    const z = tools.wide ? 1.7 : 1;
    const { box, length } = row(
      tools,
      [
        [54 * z, t.red],
        [20 * z, t.bar],
        [7 * z, t.red],
      ],
      tools.height + 40,
    );
    const lean = tools.height * tools.tan;
    tools.play(
      box,
      [
        {
          transform: `translate(${f(tools.width + lean)}px,-20px) skewX(var(--cut))`,
        },
        {
          transform: `translate(${f(-length - lean)}px,-20px) skewX(var(--cut))`,
        },
      ],
      { duration: 300, fill: "both", easing: "cubic-bezier(.35,.2,.3,1)" },
    );
  },
  pose: { on: 1300, goal: 470, win: 1000 },
};
