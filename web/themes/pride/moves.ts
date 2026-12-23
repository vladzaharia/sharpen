import type { Moves, Tools } from "../stage";

const SIX = ["#ff455b", "#ff9423", "#ffe033", "#31e278", "#46a0ff", "#bc81ff"];
/** What the flag has carried since 2018, from the hoist in. */
const CHEVRON = ["#000", "#7a4a1e", "#74d7ee", "#ffafc8", "#fff"];
const WORDS = ["", "Every", "line is", "the first", "line", ""];
const OUT = "cubic-bezier(.5,0,.9,.6)";
const px = (value: number) => `${value}px`;
const slide = (from: string, to: string): Keyframe[] => [
  { transform: `translateX(${from})` },
  { transform: `translateX(${to})` },
];

/** Something as wide as the page that lies along the cut. */
const along = (k: Tools, top: number, height: number, left = "0") =>
  k.part({
    left,
    top: px(top),
    width: left === "0" ? "100%" : "110vw",
    height: px(height),
    transform: "skewY(var(--cut))",
    transformOrigin: "0 0",
  });
/** Tape off the roll. */
function bits(
  k: Tools,
  count: number,
  size: (i: number) => [number, number],
  fly: (piece: HTMLElement, i: number, width: number) => void,
) {
  for (let i = 0; i < count; i++) {
    const [width, height] = size(i);
    const piece = k.part({
      left: "0",
      top: "0",
      width: px(width),
      height: px(height),
      background: SIX[i % 6],
    });
    fly(piece, i, width);
  }
}

export const moves: Moves = {
  /* Six blades lay the flag down, today's chevron drives in, the line stands
   * one word to a stripe, and it slides off. */
  on(k) {
    const height = k.height + k.width * k.tan + 2;
    const stripe = height / 6;
    const lying = k.width > k.height;
    const size = Math.min(stripe * 0.94, k.width * (lying ? 0.13 : 0.215));
    const flag = along(k, 0, height);
    SIX.forEach((color, i) => {
      const band = k.part(
        {
          left: "0",
          top: px(i * stripe - 0.5),
          width: "100%",
          height: px(stripe + 1),
          background: color,
          display: "flex",
          alignItems: "center",
          justifyContent: "flex-end",
        },
        flag,
      );
      k.play(band, slide(i % 2 ? "-102%" : "102%", "0"), {
        duration: 320,
        delay: i * 42,
      });
      const word = WORDS[i];
      if (word) {
        const text = k.part(
          {
            position: "static",
            font: `normal 900 ${px(size)}/1 var(--heading)`,
            fontStretch: "62%",
            letterSpacing: "-.014em",
            wordSpacing: ".06em",
            color: "#000",
            paddingInlineEnd: "5vw",
            whiteSpace: "nowrap",
          },
          band,
        );
        text.textContent = word;
        k.play(
          text,
          [
            { transform: "translateY(60%) scaleY(0)", opacity: 0 },
            { transform: "none", opacity: 1 },
          ],
          { duration: 260, delay: 520 + i * 70, easing: k.settle },
        );
      }
      k.play(band, slide("0", i % 2 ? "102%" : "-102%"), {
        duration: 300,
        delay: 1480 + i * 40,
        easing: OUT,
        fill: "forwards",
      });
    });
    const deep = Math.min(height * 0.5, k.width * (lying ? 0.42 : 0.31));
    const half = height / 2;
    const chevron = k.draw(
      `<svg width="${deep}" height="${height}" viewBox="0 0 ${deep} ${height}">${CHEVRON.map(
        (color, i) => {
          const x = deep * (1 - i * 0.17);
          const y = half * (x / deep);
          return `<path fill="${color}" d="M0 ${half - y}L${x} ${half}L0 ${half + y}z"/>`;
        },
      ).join("")}</svg>`,
      flag,
    );
    k.play(chevron, slide("-101%", "0"), {
      duration: 420,
      delay: 440,
      easing: k.settle,
    });
    k.play(chevron, slide("0", "-101%"), {
      duration: 240,
      delay: 1400,
      easing: OUT,
      fill: "forwards",
    });
  },
  /* Short strips spring from the button up the cut. */
  in(k) {
    const x = k.from.x + k.from.width / 2;
    const y = k.from.y + k.from.height * 0.4;
    bits(
      k,
      k.working ? 6 : 12,
      (i) => [22 + (i % 3) * 9, 10],
      (piece, i, width) => {
        const side = (i / (k.working ? 5 : 11) - 0.5) * 2;
        const dx = side * Math.min(Math.max(k.from.width * 0.75, 90), 190) + 24;
        const dy = -90 - (1 - Math.abs(side)) * 130 - (i % 4) * 16 - dx * k.tan;
        const turn = -9 + side * 50;
        const at = (along: number, down: number, turned: number) =>
          `translate(${x + dx * along}px,${y + dy + down}px) rotate(${turned}deg)`;
        k.play(
          piece,
          [
            {
              transform: `translate(${x - width / 2}px,${y}px) rotate(-9deg) scaleX(.2)`,
              easing: "cubic-bezier(.2,.8,.2,1)",
            },
            {
              transform: at(1, 0, turn),
              offset: 0.55,
              easing: "cubic-bezier(.5,0,.9,.5)",
            },
            { transform: at(1.15, 150, turn * 2.4), opacity: 1, offset: 0.92 },
            { transform: at(1.16, 175, turn * 2.6), opacity: 0 },
          ],
          { duration: 760, delay: (i % 4) * 22, easing: "linear" },
        );
      },
    );
  },
  /* The shot: six stripes fly the cut end to end behind a puck. */
  goal(k) {
    const stripe = k.wide ? 22 : 13;
    const long = k.width * 1.1;
    const middle = k.from.y + k.from.height / 2;
    const top =
      Math.max(k.height * 0.24, Math.min(k.height * 0.72, middle)) +
      k.width * k.tan * 0.5 -
      stripe * 3;
    const run = along(k, top, stripe * 6, "-5vw");
    SIX.forEach((color, i) => {
      const line = k.part(
        {
          left: "0",
          top: px(i * stripe),
          width: "100%",
          height: px(stripe + 0.5),
          background: color,
        },
        run,
      );
      const lag = Math.abs(i - 2.5) * 34;
      k.play(line, slide("-101%", "0"), {
        duration: 380,
        delay: lag,
        easing: "cubic-bezier(.3,.1,.2,1)",
      });
      k.play(line, slide("0", "101%"), {
        duration: 340,
        delay: 560 + lag,
        easing: OUT,
        fill: "forwards",
      });
    });
    const radius = stripe * 3.4;
    const puck = k.draw(
      `<svg width="${radius * 2}" height="${radius * 0.84}" viewBox="0 0 100 42"><path fill="#0b0e15" d="M2 13v16c0 6 21 11 48 11s48-5 48-11V13z"/><ellipse cx="50" cy="13" rx="48" ry="11" fill="#3a465e"/></svg>`,
      run,
    );
    puck.style.top = px(stripe * 3 - radius * 0.42);
    k.play(puck, slide(px(-radius * 2), px(long)), {
      duration: 430,
      easing: "cubic-bezier(.3,.1,.5,1)",
    });
  },
  /* The flag unrolls over the page, stripe by stripe, and comes down as tape. */
  win(k) {
    const stripe = (k.wide ? 0.052 : 0.05) * k.height;
    const flag = along(k, k.height * 0.36 + k.width * k.tan * 0.5, stripe * 6);
    SIX.forEach((color, i) => {
      const line = k.part(
        {
          left: "0",
          top: px(i * stripe),
          width: "100%",
          height: px(stripe + 0.5),
          background: color,
        },
        flag,
      );
      k.play(line, slide(i % 2 ? "102%" : "-102%", "0"), { delay: i * 45 });
      k.play(line, slide("0", i % 2 ? "-102%" : "102%"), {
        duration: 260,
        delay: 720 + i * 35,
        easing: OUT,
        fill: "forwards",
      });
    });
    bits(
      k,
      k.working ? 18 : 38,
      (i) => [(k.wide ? 34 : 24) + (i % 4) * 8, k.wide ? 14 : 11],
      (piece, i) => {
        const x = (((i * 61.8) % 100) / 100) * k.width;
        const turn = ((i * 47) % 90) - 54;
        const to = x - 40 + (i % 3) * 24;
        const end = turn + (i % 2 ? 200 : -200);
        k.play(
          piece,
          [
            {
              transform: `translate(${x}px,${-60 - (i % 5) * 40}px) rotate(${turn}deg)`,
            },
            {
              transform: `translate(${to}px,${k.height + 80}px) rotate(${end}deg)`,
            },
          ],
          {
            duration: 820 + (i % 6) * 70,
            delay: 380 + (i % 8) * 30,
            easing: "cubic-bezier(.35,.1,.75,.9)",
          },
        );
      },
    );
  },
  /* Six stripes ride the front of the cut. */
  change(k) {
    const stripe = k.wide ? 16 : 9;
    const lean = k.height * k.tan;
    const wide = stripe * 6 + lean;
    const front = k.draw(
      `<svg width="${wide}" height="${k.height}">${SIX.map(
        (color, i) =>
          `<path fill="${color}" d="M${lean + i * stripe} 0h${stripe + 0.5}L${(i + 1) * stripe + 0.5} ${k.height}h${-stripe - 0.5}z"/>`,
      ).join("")}</svg>`,
    );
    front.style.inset = "0 auto auto 0";
    k.play(front, slide(px(k.width), px(-wide)), {
      easing: "cubic-bezier(.35,.2,.3,1)",
    });
  },
  pose: { on: 1100, goal: 470, win: 700 },
};
