import {
  area,
  band,
  escapeXml,
  f1,
  field,
  giant,
  HEIGHT,
  INK,
  SNOW,
  STUB_X,
  stub,
  TAN,
  ticket,
  torn,
  WHITE,
  WIDTH,
  words,
} from "../draw";

const LIME = "#c9fa3d";
const PALE = "#e6fb9f";
const GREY = "#c3ced6";
const SLATE = "#6f879c";
/** Under the figures of a pair that waits. */
const DEEP = "#143350";
/** A skate, toe to the right: the boot with its tendon guard, the holder, and the blade, which is as long as the boot. */
const SKATE = {
  w: 101,
  h: 80,
  boot: "M8 5Q9 0 15 1Q20 2 21 7L23 16L40 13Q46 12 49 16L56 26Q60 31 69 33L83 36Q95 39 95 49Q95 54 90 54H12Q7 54 7 49Q7 43 9 37Q11 30 9 20ZM14 58H88L83 67H66L62 62H38L34 67H19Z",
  laces: "M45 25L53 19M51 32L59 26M59 38L66 31",
  blade:
    "M4 70H88Q93 70 96 66Q98 63 100 66Q101 80 88 80H9Q3 80 3 75Q3 70 4 70Z",
};

/** A pair in a slot, or a slot nobody has. */
export type RackSlot = null | "in" | "done" | "not";
export type Rack = {
  day: string;
  date: string;
  /** The arena, under the date; absent while it is not known. */
  arena?: string;
  slots: RackSlot[];
  /** On the strip: the time, or what the session came to. */
  word: string;
  /** "done" once pairs were sharpened, "off" when the night came to nothing. */
  tone?: "done" | "off";
};
export type Pair = {
  /** As it is cut, without the inch mark: "1/2", "90/75". */
  hollow: string;
  day: string;
  date: string;
  /** At the foot of the stub: a time. */
  foot: string;
  word: string;
  /** Waiting it is navy; "done" is lime with its stub torn off, "off" is grey. */
  tone?: "done" | "off";
};
export type Swap = Pick<Pair, "day" | "date" | "foot" | "word"> & {
  from: string;
  to: string;
};

const svg = (alt: string, drawn: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-label="${escapeXml(alt)}"><title>${escapeXml(alt)}</title>${drawn}</svg>`;
/** `boot` and `blade` are colours; `ground` is what shows through the laces. */
const skate = (
  x: number,
  y: number,
  h: number,
  boot: string,
  blade: string,
  ground: string,
) =>
  `<g transform="translate(${f1(x)} ${f1(y)}) scale(${(h / SKATE.h).toFixed(4)})"><path fill="${boot}" d="${SKATE.boot}"/><path stroke="${ground}" stroke-width="3.6" stroke-linecap="round" d="${SKATE.laces}"/><path fill="${blade}" d="${SKATE.blade}"/></g>`;
/** Nobody's skate yet: its outline, painted, so that no page shows through it. */
const outline = (x: number, y: number, h: number, color: string) => {
  const k = h / SKATE.h;
  return `<path transform="translate(${f1(x)} ${f1(y)}) scale(${k.toFixed(4)})" fill="none" stroke="${color}" stroke-width="${f1(Math.max(2.6, 3.4 / k))}" stroke-linejoin="round" stroke-linecap="round" d="${SKATE.boot}${SKATE.laces}${SKATE.blade}"/>`;
};
const slab = (x: number, y: number, w: number, h: number, color: string) => {
  const climb = (w * TAN) / 2;
  return area(
    color,
    [x, y + climb],
    [x + w, y - climb],
    [x + w, y + h - climb],
    [x, y + h + climb],
  );
};
/** "1/2" is .5 and "1 1/2" 1.5; a FIRE cut like "90/75" is flat and shallow. */
function radius(hollow: string) {
  const m = hollow.match(/^(?:(\d) )?(\d+)\/(\d+)$/);
  if (!m) return Number(hollow) || 1;
  return Number(m[2]) > 20
    ? 0.9
    : (Number(m[1]) || 0) + Number(m[2]) / Number(m[3]);
}

export type Ring = {
  /** As it is cut, without the inch mark. */
  hollow: string;
  /** Cycles left, of the ring's life. */
  left: number;
  of: number;
  low?: boolean;
};

/** A ring: what is left of it as an arc. */
export function ring({ hollow, left, of, low }: Ring, alt: string) {
  const [cx, cy, r] = [190, 204, 140];
  const share = Math.max(0.004, Math.min(0.996, left / of));
  const x = cx + r * Math.sin(share * 2 * Math.PI);
  const y = cy - r * Math.cos(share * 2 * Math.PI);
  const size = giant(hollow, 84, 176, 6);
  const number = giant(String(left), 120, 176, 8);
  const hot = low ? "#ffbd60" : LIME;
  return svg(
    alt,
    `<path fill="${INK}" d="M0 0H${WIDTH}V${HEIGHT}H0Z"/><circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#27405a" stroke-width="34"/><path fill="none" stroke="${hot}" stroke-width="34" d="M${cx} ${cy - r}A${r} ${r} 0 ${share > 0.5 ? 1 : 0} 1 ${f1(x)} ${f1(y)}"/><path fill="${SNOW}" d="${size.d}" transform="translate(${f1(cx - size.w / 2)} ${f1(cy - size.h / 2)})"/><path fill="${hot}" d="${number.d}" transform="translate(392 104)"/>` +
      words("cycles left", 392, 284, 34, 260, SNOW, {
        wide: 88,
        level: true,
      }),
  );
}

/** The session as a rack: a pair hangs in a taken slot, its blade bright once it is cut; a free slot is an outline. After it the stub is torn off. */
export function rack(
  { day, date, arena = "", slots, word, tone }: Rack,
  alt: string,
) {
  const cols = slots.length < 4 ? slots.length : Math.ceil(slots.length / 2);
  const cw = (STUB_X - (tone === "done" ? 56 : 40)) / cols;
  const ch = 276 / Math.ceil(slots.length / cols);
  const k = Math.min((cw - 18) / SKATE.w, (ch - 30) / SKATE.h);
  const w = SKATE.w * k;
  const h = SKATE.h * k;
  const off = tone === "off";
  let body = field(off ? GREY : LIME);
  slots.forEach((slot, i) => {
    const x = 14 + (i % cols) * cw + (cw - w) / 2;
    const y =
      34 +
      Math.floor(i / cols) * ch +
      (ch - h) / 2 -
      (x + w / 2 - 260) * TAN * 0.55;
    if (!slot) {
      body += outline(x + w * 0.06, y + h * 0.06, h * 0.88, INK);
      return;
    }
    body +=
      slab(x - 6, y - 9, w + 12, h + 18, INK) +
      skate(
        x + w * 0.06,
        y + h * 0.06,
        h * 0.88,
        slot === "not" ? SLATE : WHITE,
        slot === "done" ? LIME : SLATE,
        INK,
      );
  });
  body +=
    band(346, 700, INK) +
    words(word, 26, 392, 38, STUB_X - 60, off ? SNOW : LIME, { wide: 92 });
  const stubbed = stub({ day, date, rink: arena }, INK, off ? SNOW : LIME);
  return svg(
    alt,
    tone === "done" ? torn(body, stubbed) : ticket(body, stubbed),
  );
}

/** A pair: its hollow over the blade it makes. */
export function pair(
  { hollow, day, date, foot, word, tone }: Pair,
  alt: string,
) {
  const done = tone === "done";
  const [ground, ink, ice, light] = done
    ? [LIME, INK, INK, LIME]
    : tone === "off"
      ? [GREY, INK, INK, SNOW]
      : [INK, LIME, DEEP, LIME];
  const deep =
    tone === "off" ? 0 : Math.max(20, Math.min(84, 32 / radius(hollow)));
  const edge = 256;
  const figures = giant(hollow, 206, 440, 14);
  const x = (STUB_X - figures.w) / 2 - (done ? 20 : 12);
  const body =
    field(ground) +
    `<path fill="${ink}" d="${figures.d}" transform="translate(${f1(x)} 34)"/>` +
    `<path fill="${ice}" d="M0 ${edge}L16 ${edge}Q${STUB_X / 2} ${f1(edge + 2 * deep)} ${STUB_X - 16} ${edge}L${STUB_X} ${edge}V${HEIGHT}H0Z"/>` +
    words(word, 26, 390, 34, STUB_X - (done ? 200 : 60), light, {
      wide: 92,
      level: true,
    }) +
    (done ? skate(396, 308, 86, WHITE, LIME, INK) : "");
  const stubbed = stub(
    { day, date, rink: foot },
    tone ? INK : DEEP,
    tone === "off" ? SNOW : LIME,
  );
  return svg(alt, done ? torn(body, stubbed) : ticket(body, stubbed));
}

/** What was sharpened, most first: a hollow or a person and their pairs. */
export type Tally = {
  bars: { word: string; pairs: number }[];
  /** All the pairs, for the stub. */
  total: number;
  /** At the foot of the stub: "Since Sep". */
  foot?: string;
};

/** A bar for each hollow, or for each of the people with the most; the first is the tallest and lime. */
export function tallied({ bars, total, foot = "" }: Tally, alt: string) {
  const most = Math.max(1, ...bars.map((one) => one.pairs));
  const rest = Math.min(92, (HEIGHT - 158) / Math.max(1, bars.length - 1));
  let y = 20;
  const drawn = bars.map((one, at) => {
    const h = at ? rest - 10 : 124;
    const top = y;
    y += h + 10;
    const w = 150 + (one.pairs / most) * 292;
    const size = at ? Math.min(40, h * 0.62) : 72;
    const base = top + h / 2 + size / 2;
    const level = { level: true, small: 18, wide: 88 };
    return (
      area(
        at ? "#27405a" : LIME,
        [0, top],
        [w, top],
        [w - h * TAN * 2, top + h],
        [0, top + h],
      ) +
      words(one.word, 26, base, size, w - 56, at ? SNOW : INK, level) +
      words(
        String(one.pairs),
        STUB_X - 24,
        base,
        size,
        STUB_X - w - 30,
        at ? SNOW : LIME,
        { ...level, align: "end" },
      )
    );
  });
  return svg(
    alt,
    ticket(
      field(INK) + drawn.join(""),
      stub(
        {
          day: total === 1 ? "Pair" : "Pairs",
          date: String(total),
          rink: foot,
        },
        LIME,
        INK,
      ),
    ),
  );
}

/** From one hollow to another: the old one an outline, the new one full. */
export function swap({ from, to, day, date, foot, word }: Swap, alt: string) {
  const half = (x: number, w: number, hollow: string, full: boolean) => {
    const deep = Math.max(16, Math.min(66, 25 / radius(hollow)));
    const edge = 256;
    const figures = giant(hollow, 150, w - 40, 9);
    const look = `fill="${full ? INK : "none"}" stroke="${INK}" stroke-width="${full ? 0 : 4}" stroke-linejoin="round"`;
    return `<path ${look} d="M${x} ${edge}L${x + 8} ${edge}Q${x + w / 2} ${f1(edge + 2 * deep)} ${x + w - 8} ${edge}L${x + w} ${edge}V${full ? 500 : 338}H${x}Z"/><path ${look} d="${figures.d}" transform="translate(${f1(x + (w - figures.w) / 2)} 72)"/>`;
  };
  return svg(
    alt,
    ticket(
      area(PALE, [0, 0], [262, 0], [226, HEIGHT], [0, HEIGHT]) +
        area(LIME, [262, 0], [STUB_X, 0], [STUB_X, HEIGHT], [226, HEIGHT]) +
        half(16, 212, from, false) +
        half(262, 270, to, true) +
        area(INK, [0, 344], [STUB_X, 344], [STUB_X, HEIGHT], [0, HEIGHT]) +
        words(word, 26, 391, 32, STUB_X - 60, LIME, { wide: 88, level: true }),
      stub({ day, date, rink: foot }, INK, LIME),
    ),
  );
}
