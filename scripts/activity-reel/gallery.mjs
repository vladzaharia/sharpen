// The three pictures of the app's page: one sentence on the app's own colour,
// one thing it draws beside it.
import {
  BLACK,
  CYAN,
  climb,
  fact,
  GREEN,
  giant,
  headline,
  line,
  owls,
  path,
  product,
  RED,
  rect,
  ring,
  SNOW,
  source,
  TAN,
} from "./kit.mjs";

const WIDTH = 1920;
const HEIGHT = 1080;
const MARGIN = 74;
/** Where the panel begins at a height: it leans as the app's own panels do. */
const edge = (y) => 880 - y * TAN;

const panel = (color) =>
  path(`M${edge(0)} 0H${WIDTH}V${HEIGHT}H${edge(HEIGHT)}Z`, color);

/** Lines of one width each, from margin to panel; `wide` decides how high a line gets. */
function sentence(lines, gap) {
  const set = lines.map(([text, wide, more = 0]) => {
    const { w } = headline(text, 100, 9999, { wide });
    return { text, wide, ratio: 100 / w, after: gap + more };
  });
  let y = 0;
  const rows = [];
  // The panel leans, so a lower line is a little shorter: settle the heights first.
  let top = 0;
  for (let round = 0; round < 6; round++) {
    y = top;
    rows.length = 0;
    for (const { text, wide, ratio, after } of set) {
      const h = (edge(y) - 2 * MARGIN) * ratio;
      const w = edge(y + h / 2) - 2 * MARGIN;
      rows.push({ text, wide, y, h: w * ratio });
      y += w * ratio + after;
    }
    top += (HEIGHT - (y - gap) - top) / 2;
  }
  return rows
    .map(({ text, wide, y, h }) => {
      const { d, w } = headline(text, h, 9999, { wide });
      return climb(
        MARGIN + w / 2,
        path(d, BLACK, ` transform="translate(${MARGIN} ${y.toFixed(1)})"`),
      );
    })
    .join("");
}

/* ---- the reply: the message as Discord shows it (capture-ticket.mjs) */
const shot = source("scripts/activity-reel/ticket-message.png");
const shotSize = [shot.readUInt32BE(16), shot.readUInt32BE(20)];
export const reply = () =>
  rect(0, 0, WIDTH, HEIGHT, CYAN) +
  panel("#1a1a1e") +
  `<image x="888" y="${Math.round((HEIGHT - shotSize[1]) / 2)}" width="${shotSize[0]}" height="${shotSize[1]}" href="data:image/png;base64,${shot.toString("base64")}"/>` +
  sentence(
    [
      ["One tap", 80],
      ["and you’re", 70, 26],
      ["in", 118],
    ],
    56,
  );

/* ---- the lineup: numbered sweaters on the ice */
const { ICE, sweater } = product;
const circle = (x, y, r) =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="none" stroke="${ICE.red}" stroke-width="6"/>` +
  line(
    [-1, 1]
      .map(
        (s) =>
          `M${x + s * r} ${y - 34}h${s * 34}M${x + s * r} ${y + 34}h${s * 34}`,
      )
      .join(""),
    ICE.red,
    6,
  );
const skater = (id, who, x, y, size = 290) => {
  const { name, number, captain } = product.player(product.ICE_OWLS, who);
  return (
    sweater(id, owls, { number }, x - size / 2, y, size) +
    fact(
      captain ? `${name} ${captain}` : name,
      x,
      y + size * 0.98 + 50,
      34,
      ICE.ink,
      "middle",
    )
  );
};
export const lineup = () =>
  rect(0, 0, WIDTH, HEIGHT, RED) +
  panel(ICE.sheet) +
  `<clipPath id="ice"><path d="M${edge(0)} 0H${WIDTH}V${HEIGHT}H${edge(HEIGHT)}Z"/></clipPath><g clip-path="url(#ice)">` +
  rect(700, 0, 1300, 30, ICE.blue) +
  circle(1090, 632, 200) +
  circle(1650, 632, 200) +
  `<path d="M1180 962V900A190 160 0 0 1 1560 900V962Z" fill="${ICE.crease}" stroke="${ICE.red}" stroke-width="6"/>` +
  rect(700, 959, 1300, 6, ICE.red) +
  "</g>" +
  skater("lw", "Dunlop", 1090, 50) +
  skater("c", "Hollander", 1370, 50) +
  skater("rw", "Shoresy", 1650, 50) +
  skater("ld", "Dolo", 1090, 452) +
  skater("rd", "Hitch", 1650, 452) +
  skater("g", "Goldberg", 1370, 700) +
  sentence(
    [
      ["Set", 118],
      ["your", 96, 66],
      ["lines", 86],
    ],
    56,
  );

/* ---- the receipt: the hollow, and what it took */
export const sharpening = () => {
  const hollow = giant("1/2", 460, 590);
  const row = (y, name, value) =>
    rect(930, y - 84, 916, 3, "#3a4347") +
    fact(name, 930, y, 42, SNOW) +
    fact(value, 1846, y, 42, SNOW, "end");
  return (
    rect(0, 0, WIDTH, HEIGHT, GREEN) +
    panel(BLACK) +
    ring(918, 190, 310) +
    climb(
      1600,
      path(hollow.d, SNOW, ` transform="translate(${1846 - hollow.w} 90)"`),
    ) +
    row(744, "Cut", "1/2″") +
    row(870, "Passes", "6") +
    row(996, "Ring usage", "12 cycles") +
    sentence(
      [
        ["Know", 80],
        ["your", 90, 66],
        ["hollow", 67],
      ],
      56,
    )
  );
};
