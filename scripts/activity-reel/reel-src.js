// The Discord preview, picture by picture: the ticket arrives, In is pressed,
// nobody is in goal, number 33 fills the net, and the game is won.
import {
  BLACK,
  climb,
  game,
  giant,
  group,
  INK,
  LIME,
  net,
  northshore,
  owls,
  own,
  path,
  product,
  rect,
  SNOW,
  source,
  TAN,
} from "./kit.mjs";

export const fps = 30;
export const frames = 288;

const WIDTH = 1024;
const HEIGHT = 576;
const AMBER = "#ffbd60";
const {
  announced,
  band,
  beside,
  field,
  holes,
  paint,
  polygon,
  punch,
  read,
  sign,
  stub,
  sweater,
  ticket,
  words,
  yours,
} = product;
const us = paint(owls);

const clamp = (v) => Math.min(1, Math.max(0, v));
/** How far a move is that begins at `from` and takes `length` pictures. */
const move = (frame, from, length) => clamp((frame - from) / length);
const out = (v) => 1 - (1 - v) ** 3;
const both = (v) => (v < 0.5 ? 16 * v ** 5 : 1 - (2 - 2 * v) ** 5 / 2);
const place = (x, y, scale, body) =>
  group(`translate(${x.toFixed(2)} ${y.toFixed(2)}) scale(${scale})`, body);

/* ---- the faces, in the ticket's own 680 by 408 */
const inner = (svg) =>
  svg.replace(/^<svg[^>]*>(<title>.*?<\/title>)?/, "").replace(/<\/svg>$/, "");
const card = own("card", inner(announced(game, "")));
const mine = own(
  "mine",
  inner(
    yours(
      { ...game, who: "Conway", number: "96", word: "You are in", kit: "dark" },
      "",
    ),
  ),
);
const crest = sign(owls, 20, 280, 108);
const hole = own(
  "hole",
  ticket(
    field(AMBER) +
      words("No goalie", 26, 122, 60, 500, INK, { wide: 92 }) +
      net(153, 131, 266, INK, 4) +
      crest,
    stub(game, INK, AMBER),
    net(153, 131, 266, "#000"),
  ),
);
const goalie = (id) => sweater(id, owls, { number: "33" }, 210, 158, 246);
const filled = own(
  "full",
  ticket(
    field(us.field) +
      words("Goldberg is in", 26, 122, 60, 500, us.ink, { wide: 88 }) +
      net(153, 131, 266, us.deep) +
      goalie("g") +
      crest,
    stub(game, us.deep, us.onDeep),
  ),
);

/** The score, cut where the share of the goals puts it; the stub comes off with a win. */
const JAG = [
  0, 7, -3, 5, -6, 3, 8, -2, 6, -5, 2, 7, -4, 5, 0, 6, -5, 3, 7, -3, 4, -6, 5,
  1, -3,
];
const score = (() => {
  const cut = 4 / 6;
  const y = 70 + 236 * cut + (cut - 0.5) * 34;
  const low = beside(northshore, owls, us.field);
  const figures = giant("4–2", 236, 356);
  const top = y - figures.h * cut;
  const half = (id, from, to, color, down) =>
    `<clipPath id="${id}"><path d="M-20 ${from}H720V${to}H-20Z"/></clipPath>` +
    group(
      `translate(0 ${down})`,
      `<g clip-path="url(#${id})">${path(figures.d, color, ` transform="translate(24 ${top.toFixed(1)})"`)}</g>`,
    );
  return (
    field(us.field) +
    band(y + 30, 900, low) +
    climb(
      0,
      half("up", -200, y + 0.4, us.ink, 0) +
        half(
          "down",
          y - 0.4,
          900,
          read(low, paint(northshore).ink, INK, "#ffffff"),
          68,
        ),
    ) +
    band(y, y + 68, "#ffffff") +
    words("Won", 26, y + 52, 40, 322, INK, { wide: 88 }) +
    sign(owls, 362, Math.min(236, y - 88), 160)
  );
})();
const whole = own("won", ticket(score, stub(game, us.deep, us.onDeep)));
const rip = JAG.map((j, i) => [520 + j * 0.9, i * 17]);
const kept = own(
  "kept",
  `<clipPath id="k"><path d="${polygon([0, 0], ...rip, [0, 408])}"/></clipPath><g clip-path="url(#k)">${punch("m", score, holes())}</g>`,
);
const torn = own(
  "torn",
  `<clipPath id="t"><path d="${polygon(...rip.map(([x, y]) => [x + 28, y]), [680, 408], [680, 0])}"/></clipPath><g clip-path="url(#t)">${punch("m", stub(game, us.deep, us.onDeep), holes())}</g>`,
);
const final = (away) =>
  away === 0
    ? whole
    : kept +
      group(
        `translate(${-28 + 94 * away} ${26 * away}) rotate(${7 * away} 614 204) scale(${1 - 0.12 * away})`,
        torn,
      );

/* ---- the message's own buttons, as Discord draws them (capture-ticket.mjs) */
const shot = source("scripts/activity-reel/ticket-buttons.png");
const [shotWidth, shotHeight] = [shot.readUInt32BE(16), shot.readUInt32BE(20)];
/** Where each button lies in the picture: In, Maybe, Out, More. */
const BUTTONS = [
  [0, 121],
  [143, 202],
  [366, 155],
  [543, 177],
];
/** In goes down under the finger, and the others step back. */
const row = (pressed) =>
  BUTTONS.map(([x, w], i) => {
    const s = i ? 1 : 1 - 0.14 * pressed;
    const [cx, cy] = [x + w / 2, shotHeight / 2];
    return group(
      `translate(${cx} ${cy}) scale(${s.toFixed(4)}) translate(${-cx} ${-cy})`,
      `<g opacity="${(i ? 1 - 0.65 * pressed : 1).toFixed(3)}"><clipPath id="b${i}"><rect x="${x + 1}" y="1" width="${w - 2}" height="${shotHeight - 3}" rx="23"/></clipPath><image clip-path="url(#b${i})" width="${shotWidth}" height="${shotHeight}" href="data:image/png;base64,${shot.toString("base64")}"/></g>`,
    );
  }).join("");

/* ---- the picture */
const BIG = 1.3;
const LEFT = (WIDTH - 680 * BIG) / 2;
const TOP = (HEIGHT - 408 * BIG) / 2;
const SMALL = 1.04;
const large = (body) => place(LEFT, TOP, BIG, body);
const message = (pressed) =>
  place((WIDTH - 680 * SMALL) / 2, TOP, SMALL, card) +
  place(
    (WIDTH - 680 * SMALL) / 2,
    TOP + 408 * SMALL + 22,
    (680 * SMALL) / shotWidth,
    row(pressed),
  );
/** One leaves up the climb while the next comes up behind it. */
const change = (v, before, after) => {
  const slide = (x, body) => place(x, -x * TAN, 1, body);
  if (v <= 0) return before;
  if (v >= 1) return after;
  return slide(both(v) * WIDTH, before) + slide((both(v) - 1) * WIDTH, after);
};

/** The last goal's paper: thrown up where the stub tears, gone before the next ticket. */
const PAPER = Array.from({ length: 130 }, (_, i) => {
  const some = (n) => {
    const v = Math.sin((i + 1) * 12.9898 + n * 78.233) * 43758.5453;
    return v - Math.floor(v);
  };
  return {
    x: 782 + (some(1) - 0.5) * 60,
    y: 80 + some(2) * 420,
    vx: (some(3) - 0.62) * 1050,
    vy: -420 - some(4) * 620,
    size: 15 + some(5) * 17,
    turn: some(6) * 360,
    spin: (some(7) - 0.5) * 900,
    color: [LIME, SNOW, us.field, "#ffc94a"][i % 4],
  };
});
const paper = (t) =>
  t <= 0
    ? ""
    : PAPER.map(({ x, y, vx, vy, size, turn, spin, color }) => {
        const drag = (1 - Math.exp(-1.5 * t)) / 1.5;
        const [px, py] = [x + vx * drag, y + vy * drag + 780 * t * t];
        if (py > HEIGHT + 30) return "";
        return group(
          `translate(${px.toFixed(1)} ${py.toFixed(1)}) rotate(${(turn + spin * t).toFixed(1)}) scale(1 ${Math.cos(t * 9 + turn).toFixed(3)})`,
          rect(-size / 2, -size / 4, size, size / 2, color),
        );
      }).join("");

const PRESS = 36;
const YOURS = 47;
const HOLE = 96;
const DROP = 140;
const FLOOD = 149;
const WON = 194;
const TEAR = 214;
const AGAIN = 264;
const CHANGE = 16;

/** Number 30 comes down into the empty net; the club's colour rises to meet him. */
const goal = (frame) => {
  const flood = move(frame, FLOOD, 13);
  if (flood >= 1) return filled;
  const drop = move(frame, DROP, 10);
  if (!drop) return hole;
  const rise = 480 - 490 * both(flood) ** 0.9;
  return (
    hole +
    `<clipPath id="face"><rect width="680" height="408"/></clipPath><g clip-path="url(#face)">${group(`translate(0 ${(-430 * (1 - drop * drop)).toFixed(1)})`, goalie("down"))}</g>` +
    (flood
      ? `<clipPath id="flood"><path d="${polygon([0, rise], [680, rise - 680 * TAN], [680, 500], [0, 500])}"/></clipPath><g clip-path="url(#flood)">${filled}</g>`
      : "")
  );
};

export function draw(frame) {
  const pressed =
    out(move(frame, PRESS, 4)) * (1 - out(move(frame, PRESS + 6, 5)));
  const start = message(0);
  const scene =
    frame < HOLE
      ? change(move(frame, YOURS, CHANGE), message(pressed), large(mine))
      : frame < WON
        ? change(move(frame, HOLE, CHANGE), large(mine), large(goal(frame)))
        : frame < AGAIN
          ? change(
              move(frame, WON, CHANGE),
              large(filled),
              large(final(out(move(frame, TEAR, 18)))),
            )
          : change(move(frame, AGAIN, CHANGE), large(final(1)), start);
  return rect(0, 0, WIDTH, HEIGHT, BLACK) + scene + paper((frame - TEAR) / fps);
}
