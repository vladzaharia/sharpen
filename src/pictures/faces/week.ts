import {
  AMBER,
  area,
  type Club,
  escapeXml,
  f1,
  INK,
  mix,
  paint,
  polygon,
  punch,
  read,
  SNOW,
  TAN,
  WHITE,
  words,
} from "../draw";
import type { DayPicture, WeekPicture } from "../spec";

/** A strip about a seventh of its width high: the days, then the stub. */
const WIDTH = 680;
const HEIGHT = 92;
const TORN = 496;
const DAY = 67;
const LEFT = 13;

const svg = (w: number, h: number, alt: string, drawn: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${escapeXml(alt)}"><title>${escapeXml(alt)}</title>${drawn}</svg>`;

/** A row of small holes with a bite at each end, down or along the paper. */
const perforation = (x: number, height: number, r: number) => {
  const n = Math.floor((height - 2 * r - 8) / 13);
  const y0 = height / 2 - (n - 1) * 6.5;
  return [
    `<circle cx="${x}" cy="0" r="${r}"/><circle cx="${x}" cy="${height}" r="${r}"/>`,
    ...Array.from(
      { length: n },
      (_, i) => `<circle cx="${x}" cy="${f1(y0 + i * 13)}" r="2.6"/>`,
    ),
  ].join("");
};

const slab = (
  x: number,
  y: number,
  w: number,
  h: number,
  color: string,
  line?: string,
) => {
  const rise = (w * TAN) / 2;
  return `<path fill="${color}"${line ? ` stroke="${line}" stroke-width="2.5"` : ""} d="${polygon([x, y + rise], [x + w, y - rise], [x + w, y + h - rise], [x, y + h + rise])}"/>`;
};

/** The name in one line, or in two where it is long. */
const rows = (name: string) => {
  if (name.length <= 18) return [name];
  const middle = name.length / 2;
  const at = [...name.matchAll(/ /g)]
    .map(({ index }) => index)
    .sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle))[0];
  return at === undefined ? [name] : [name.slice(0, at), name.slice(at + 1)];
};

/** A rink's week in one low strip: the days with ice stand out, and among them the days the club goes. */
export function week(
  of: Omit<WeekPicture, "us"> & { us: Club },
  alt: string,
): string {
  const p = paint(of.us);
  const dark = of.kind === "drop-in";
  const ground = dark ? p.deep : SNOW;
  const lit = dark ? SNOW : INK;
  const dim = dark ? mix(p.deep, SNOW, 0.5) : "#7c8d9a";
  const gone = dark ? mix(p.deep, SNOW, 0.28) : "#b9c5cd";
  let body = area(ground, [0, 0], [WIDTH, 0], [WIDTH, HEIGHT], [0, HEIGHT]);
  of.days.forEach(({ day, date, ice }, i) => {
    const x = LEFT + i * DAY;
    const back = {
      open: lit,
      club: p.field,
      hole: AMBER,
      full: ground,
      over: undefined,
      none: undefined,
    }[ice];
    if (back)
      body += slab(
        x + 3,
        11,
        DAY - 6,
        HEIGHT - 22,
        back,
        ice === "full" ? dim : undefined,
      );
    const color =
      ice === "over"
        ? gone
        : ice === "none" || ice === "full"
          ? dim
          : read(back as string, dark ? INK : SNOW, WHITE);
    const middle = x + DAY / 2;
    const climb = (drawn: string) =>
      `<g transform="translate(0 ${f1(middle * TAN)})">${drawn}</g>`;
    const line = { wide: 92, align: "middle", small: 12 } as const;
    body += climb(
      words(day, middle, 36, 15, DAY - 16, color, line) +
        words(date, middle, 70, 26, DAY - 18, color, line),
    );
  });
  const stub = dark ? p.field : p.deep;
  const pen = dark ? p.ink : p.onDeep;
  const room = WIDTH - TORN - 34;
  const name = rows(of.rink);
  const put = (text: string, y: number, h: number, wide: number) =>
    words(text, TORN + 20, y, h, room, pen, { wide, level: true, small: 11 });
  body += area(stub, [TORN, 0], [WIDTH, 0], [WIDTH, HEIGHT], [TORN, HEIGHT]);
  body +=
    put(
      dark ? "Drop-in" : "Stick and Puck",
      name.length > 1 ? 34 : 43,
      21,
      100,
    ) +
    name
      .map((part, i) => put(part, name.length > 1 ? 56 + i * 19 : 70, 14, 84))
      .join("");
  return svg(
    WIDTH,
    HEIGHT,
    alt,
    punch("m", body, perforation(TORN, HEIGHT, 9), WIDTH, HEIGHT),
  );
}

const SIDE = 170;
/** One day of it, small enough to stand beside the words. */
export function day(
  of: Omit<DayPicture, "us"> & { us: Club },
  alt: string,
): string {
  const p = paint(of.us);
  const dark = of.kind === "drop-in";
  const ground = of.hole ? AMBER : dark ? p.deep : p.field;
  const pen = of.hole ? INK : dark ? p.onDeep : p.ink;
  const climb = `translate(0 ${f1((SIDE / 2) * TAN)})`;
  const line = { align: "middle", small: 20 } as const;
  const body =
    area(ground, [0, 0], [SIDE, 0], [SIDE, SIDE], [0, SIDE]) +
    `<g transform="${climb}">${words(of.day, SIDE / 2, 62, 28, 120, pen, { ...line, wide: 100 })}${words(of.date, SIDE / 2, 138, 62, 124, pen, { ...line, wide: 100 })}</g>`;
  const bites = Array.from(
    { length: 5 },
    (_, i) => `<circle cx="0" cy="${17 + i * 34}" r="9"/>`,
  ).join("");
  return svg(SIDE, SIDE, alt, punch("m", body, bites, SIDE, SIDE));
}
