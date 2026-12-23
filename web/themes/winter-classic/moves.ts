import type { Moves, Tools } from "../stage";

/** Quarter past four: the last sun, and everything it does not reach. */
const day = () => ({
  dusk: "#1f3143",
  shadow: "#25394d",
  ...(document.documentElement.dataset.wornScheme === "light"
    ? {
        ice: "#d3dde6",
        ink: "#000",
        snow: "#fff",
        under: "#8eabc6",
        shade: "#b3c8db",
      }
    : {
        ice: "#3b5268",
        ink: "#f8fbfc",
        snow: "#f8fbfc",
        under: "#a3bfd6",
        shade: "#25394d",
      }),
});
const SUN = "#ffc58f";
const OUT = "cubic-bezier(.5,0,.9,.6)";
const px = (value: number) => `${value}px`;
const move = (x: number, y: number, then = "") => ({
  transform: `translate(${x}px,${y}px) ${then}`,
});

/** A line along the cut, as wide as the page and a little more. */
const along = (k: Tools, top: number, height: number, background: string) =>
  k.part({
    left: "-5vw",
    top: px(top),
    width: "110vw",
    height: px(height),
    background,
    transform: "skewY(var(--cut))",
    transformOrigin: "0 0",
  });

/** A long low drift: a long side to the wind, a knife edge, the sun on its back. */
const drift = (k: Tools, width: number, height: number, inside?: Element) => {
  const c = day();
  const w = width;
  const h = height;
  return k.draw(
    `<svg width="${w}" height="${h}" viewBox="0 0 100 40" preserveAspectRatio="none"><path fill="${c.snow}" d="M0 40C20 39 34 3 62 2C76 2 78 30 100 40z"/><path fill="${c.under}" d="M62 2C76 2 78 30 100 40H70C70 24 64 14 62 2z"/><path fill="${SUN}" d="M62 2C48 3 37 15 27 27C41 16 51 9 62 8z"/></svg>`,
    inside,
  );
};

/** Slabs off a blade: up, and back down. */
function slabs(k: Tools, count: number, x: number, y: number, spread: number) {
  const c = day();
  for (let i = 0; i < count; i++) {
    const side = (i / (count - 1) - 0.5) * 2;
    const width = 16 + (i % 3) * 9;
    const piece = k.part({
      left: "0",
      top: "0",
      width: px(width),
      height: px(9 + (i % 2) * 4),
      background: i % 3 ? c.snow : c.under,
      clipPath: "polygon(12% 0,100% 0,88% 100%,0 100%)",
    });
    const dx = side * spread;
    const top = y - 60 - (1 - Math.abs(side)) * 90 - (i % 4) * 14;
    k.play(
      piece,
      [
        { ...move(x, y, "rotate(-5deg) scale(.3)"), opacity: 1 },
        {
          ...move(x + dx, top - dx * k.tan, `rotate(${side * 50}deg)`),
          opacity: 1,
          offset: 0.55,
          easing: OUT,
        },
        {
          ...move(x + dx * 1.2, y + 50 - dx * k.tan, `rotate(${side * 90}deg)`),
          opacity: 0,
        },
      ],
      { duration: 620, delay: 180 + (i % 4) * 20 },
    );
  }
}

export const moves: Moves = {
  /* Snow comes down over the page, one stroke clears it along the cut, and the
   * sentence stands there with its shadow. */
  on(k) {
    const c = day();
    const lean = k.width * k.tan;
    const sheet = k.part({
      left: "0",
      top: "0",
      width: "100%",
      height: px(k.height),
      background: c.snow,
    });
    drift(k, k.width * 1.2, 70, sheet).style.cssText +=
      "left:-10%;top:100%;transform:scaleY(-1)";
    k.play(sheet, [move(0, -k.height - 80), move(0, 0)], { duration: 420 });
    k.play(sheet, [move(0, 0), move(0, k.height + 80)], {
      duration: 370,
      delay: 1600,
      easing: OUT,
      fill: "forwards",
    });
    const size = Math.min(k.width * (k.wide ? 0.075 : 0.13), 96);
    const height = size * 3.4;
    const top = k.height * 0.4 + lean / 2 - height / 2;
    const cleared = along(k, top, height, c.ice);
    sheet.appendChild(cleared);
    k.play(
      cleared,
      [{ clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0 0 0 0)" }],
      { duration: 330, delay: 440, easing: "cubic-bezier(.3,.1,.2,1)" },
    );
    for (const at of [0.83, 0.9])
      k.part(
        {
          left: "0",
          top: px(height * at),
          width: "100%",
          height: "1.5px",
          background: c.under,
        },
        cleared,
      );
    const words = (color: string, shadow: boolean) => {
      const line = k.part(
        {
          left: "5vw",
          width: "100vw",
          top: px(height * 0.14),
          textAlign: "center",
          font: `normal 900 ${px(size)}/1 var(--heading)`,
          fontStretch: "62%",
          color,
          transformOrigin: "50% 100%",
        },
        cleared,
      );
      line.textContent = "First one there shovels";
      k.play(
        line,
        [
          {
            opacity: 0,
            transform: shadow ? "skewX(-60deg) scaleY(.2)" : "none",
          },
          {
            opacity: 1,
            transform: shadow ? "skewX(-60deg) scaleY(.9)" : "none",
          },
        ],
        { duration: 260, delay: shadow ? 800 : 700 },
      );
      return line;
    };
    words(c.shade, true).style.top = px(height * 0.14 + size * 0.9);
    words(c.ink, false);
  },
  /* A blade runs along the top of the answer: a small bank ahead of it, a line
   * of snow behind it, and slabs that fly up and fall back. */
  in(k) {
    const c = day();
    const long = k.from.width + 36;
    const x = k.from.x - 18;
    const y = k.from.y;
    const line = k.part({
      left: px(x),
      top: px(y + (long * k.tan) / 2 - 2),
      width: px(long),
      height: "4px",
      background: c.snow,
      transform: "skewY(var(--cut))",
      transformOrigin: "0 0",
    });
    k.play(
      line,
      [{ clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0 0 0 0)" }],
      { duration: 300 },
    );
    k.play(line, [{ opacity: 1 }, { opacity: 0 }], {
      duration: 260,
      delay: 600,
      fill: "forwards",
    });
    const bank = drift(k, 46, 18);
    k.play(
      bank,
      [
        move(x, y + long * k.tan * 0.5 - 16),
        {
          ...move(x + long - 30, y - long * k.tan * 0.5 - 16),
          opacity: 1,
          offset: 0.8,
        },
        { ...move(x + long, y - long * k.tan * 0.5 - 12), opacity: 0 },
      ],
      { duration: 380 },
    );
    slabs(k, k.working ? 5 : 12, x + long * 0.7, y, Math.min(long * 0.6, 150));
  },
  /* A hard stop: two lines come in along the cut and the ice goes up in three
   * low banks. */
  goal(k) {
    const c = day();
    const middle = k.from.y + k.from.height / 2;
    const y =
      Math.max(k.height * 0.3, Math.min(k.height * 0.7, middle)) +
      (k.width * k.tan) / 2;
    for (const [at, height] of [
      [0, 5],
      [12, 3],
    ] as const) {
      const line = along(k, y + at, height, c.snow);
      k.play(
        line,
        [{ clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0 0 0 0)" }],
        { duration: 300, delay: at * 4, easing: "cubic-bezier(.3,.1,.2,1)" },
      );
      k.play(line, [{ opacity: 1 }, { opacity: 0 }], {
        duration: 240,
        delay: 800,
        fill: "forwards",
      });
    }
    for (let i = 0; i < 3; i++) {
      const width = k.width * (0.62 - i * 0.1);
      const height = Math.min(k.height * (0.17 - i * 0.03), 150);
      const x = k.width * (0.04 + i * 0.3);
      const top = y - height - (x + width / 2 - k.width / 2) * k.tan;
      const bank = drift(k, width, height);
      bank.style.transformOrigin = "50% 100%";
      k.play(
        bank,
        [
          { ...move(x - 60, top, "skewY(var(--cut)) scaleY(0)"), opacity: 1 },
          {
            ...move(x, top, "skewY(var(--cut)) scaleY(1)"),
            opacity: 1,
            offset: 0.35,
          },
          {
            ...move(x + 40, top, "skewY(var(--cut)) scaleY(.85)"),
            opacity: 1,
            offset: 0.7,
          },
          { ...move(x + 70, top, "skewY(var(--cut)) scaleY(0)"), opacity: 0 },
        ],
        { duration: 800, delay: 260 + i * 60, easing: "linear" },
      );
    }
  },
  /* Dusk. One hard strip of sun, the W standing in it, its shadow down the ice,
   * and snow settling on both. */
  win(k) {
    const c = day();
    const fade = (piece: Element, delay: number) => {
      k.play(piece, [{ opacity: 0 }, { opacity: 1 }], { duration: 240, delay });
      k.play(piece, [{ opacity: 1 }, { opacity: 0 }], {
        duration: 260,
        delay: 1520,
        fill: "forwards",
      });
    };
    fade(
      k.part({
        left: "0",
        top: "0",
        width: "100%",
        height: "100%",
        background: c.dusk,
      }),
      0,
    );
    const size = Math.min(k.height * 0.34, k.width * 0.6);
    const top = k.height * 0.2;
    const sun = k.part({
      left: px((k.width - size) / 2),
      top: px(top),
      width: px(size),
      height: px(size),
      background: SUN,
      clipPath: "polygon(0 8.75%,100% 0,100% 91.25%,0 100%)",
    });
    fade(sun, 260);
    for (const shadow of [true, false]) {
      const letter = k.part({
        left: px((k.width - size) / 2),
        top: px(shadow ? top + size * 0.82 : top),
        width: px(size),
        font: `normal 900 ${px(size * 0.9)}/${px(size)} var(--heading)`,
        fontStyle: "normal",
        fontStretch: "62%",
        textAlign: "center",
        color: shadow ? c.shadow : "#0e1a26",
        transformOrigin: "50% 80%",
      });
      letter.textContent = "W";
      if (shadow) letter.style.background = "none";
      fade(letter, 420);
      if (shadow)
        k.play(
          letter,
          [
            { transform: "skewX(-55deg) scaleY(0)" },
            { transform: "skewX(-55deg) scaleY(1.6)" },
          ],
          { duration: 600, delay: 420 },
        );
    }
    for (let i = 0; i < (k.working ? 16 : 34); i++) {
      const size = 5 + (i % 3) * 3;
      const flake = k.part({
        left: "0",
        top: "0",
        width: px(size),
        height: px(size * 0.6),
        background: c.snow,
      });
      const x = (((i * 61.8) % 100) / 100) * k.width;
      const rest = top + ((i * 37) % 100) * 0.01 * k.height * 0.6;
      k.play(
        flake,
        [
          { ...move(x, -30 - (i % 5) * 30, "rotate(-5deg)"), opacity: 1 },
          { ...move(x - 30, rest, "rotate(-5deg)"), opacity: 1 },
        ],
        { duration: 900 + (i % 6) * 80, delay: 200 + (i % 8) * 40 },
      );
      k.play(flake, [{ opacity: 1 }, { opacity: 0 }], {
        duration: 240,
        delay: 1540,
        fill: "forwards",
      });
    }
  },
  /* A ridge of snow rides the cut, its shadow ahead of it. */
  change(k) {
    const c = day();
    const lean = k.height * k.tan;
    const ridge = k.wide ? 34 : 20;
    const wide = lean + ridge * 3;
    const face = (from: number, width: number, fill: string) =>
      `<path fill="${fill}" d="M${lean + from} 0h${width}L${from + width} ${k.height}h${-width}z"/>`;
    const front = k.draw(
      `<svg width="${wide}" height="${k.height}">${face(0, ridge * 1.6, c.shade)}${face(ridge * 1.6, ridge, c.snow)}${face(ridge * 2.6, ridge * 0.4, c.under)}</svg>`,
    );
    front.style.inset = "0 auto auto 0";
    k.play(front, [move(k.width, 0), move(-wide, 0)], {
      easing: "cubic-bezier(.35,.2,.3,1)",
    });
  },
  pose: { on: 1300, goal: 620, win: 1200 },
};
