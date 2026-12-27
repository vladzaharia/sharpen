import {
  AMBER,
  area,
  escapeXml,
  f1,
  INK,
  polygon,
  SNOW,
  TAN,
  WHITE,
  words,
} from "../draw";
import type { DayPart, WeekPicture } from "../spec";

/** Seven days side by side, about a sixth of the width high. */
const WIDTH = 680;
const HEIGHT = 112;
const DAY = 95;
const LEFT = (WIDTH - 7 * DAY) / 2;
/** The card's own colors: Stick and Puck on ice, Drop-in on navy. */
const LOOK = {
  "stick-puck": {
    ground: SNOW,
    day: INK,
    pen: WHITE,
    next: "#1f5eff",
    nextPen: WHITE,
    quiet: "#6d7f8d",
    gone: "#93a3ae",
    strike: "#6d7f8d",
  },
  "drop-in": {
    ground: "#0b2a4a",
    day: SNOW,
    pen: INK,
    next: "#7fd6ff",
    nextPen: INK,
    quiet: "#8fa9bf",
    gone: "#6b88a1",
    strike: "#8fa9bf",
  },
} as const;

const slab = (x: number, y: number, w: number, h: number, color: string) => {
  const rise = (w * TAN) / 2;
  return `<path fill="${color}" d="${polygon([x, y + rise], [x + w, y - rise], [x + w, y + h - rise], [x, y + h + rise])}"/>`;
};

const rays = (from: number, to: number, r0: number, r1: number, n: number) =>
  Array.from({ length: n }, (_, i) => {
    const a = ((from + ((to - from) * i) / Math.max(1, n - 1)) * Math.PI) / 180;
    return `M${f1(Math.cos(a) * r0)} ${f1(Math.sin(a) * r0)}L${f1(Math.cos(a) * r1)} ${f1(Math.sin(a) * r1)}`;
  }).join("");
/** Before noon the sun comes up, until five it is up, and then the moon is. About 24 units wide around the middle. */
const SIGNS: Record<DayPart, (color: string) => string> = {
  morning: (c) =>
    `<g transform="translate(0 5)"><path fill="${c}" d="M-6.5 0A6.5 6.5 0 0 1 6.5 0Z"/><path stroke="${c}" stroke-width="2.8" stroke-linecap="round" d="M-12 4.6H12${rays(-150, -30, 9.6, 13.2, 3)}"/></g>`,
  afternoon: (c) =>
    `<circle r="5.6" fill="${c}"/><path stroke="${c}" stroke-width="2.8" stroke-linecap="round" d="${rays(0, 315, 8.8, 12.2, 8)}"/>`,
  evening: (c) =>
    `<path fill="${c}" d="M2.6 -10.6A10.8 10.8 0 1 0 10.9 3.4A8.6 8.6 0 0 1 2.6 -10.6Z"/>`,
};

/** A rink's week in one low strip: a day with ice stands out with the parts of the day it has beside its date, the next one most of all. A day that is over is struck out, one without ice is only quiet. */
export function week(of: WeekPicture, alt: string): string {
  const look = LOOK[of.kind];
  let body = area(
    look.ground,
    [0, 0],
    [WIDTH, 0],
    [WIDTH, HEIGHT],
    [0, HEIGHT],
  );
  of.days.forEach(({ day, date, ice, parts }, i) => {
    const x = LEFT + i * DAY;
    const next = ice === "next";
    const on = next || ice === "open";
    if (on)
      body += next
        ? slab(x + 1, 5, DAY - 2, HEIGHT - 10, look.next)
        : slab(x + 4, 13, DAY - 8, HEIGHT - 26, look.day);
    const pen = next ? look.nextPen : on ? look.pen : look.quiet;
    const color = ice === "over" ? look.gone : pen;
    const signs = on ? parts : [];
    const middle = x + (signs.length ? DAY * 0.37 : DAY / 2);
    const wide = signs.length ? DAY * 0.5 : DAY - 30;
    // The words climb over the whole width; here each day climbs around its own middle.
    const climb = (drawn: string) =>
      `<g transform="translate(0 ${f1((x + DAY / 2) * TAN)})">${drawn}</g>`;
    const line = { wide: 92, align: "middle", small: 12 } as const;
    body += climb(
      words(day, middle, 45, 16, wide, color, line) +
        words(date, middle, 82, 28, wide, color, line),
    );
    const step = 29;
    signs.forEach((part, at) => {
      const sx = x + DAY * 0.8;
      const sy =
        HEIGHT / 2 +
        (at - (signs.length - 1) / 2) * step +
        (x + DAY / 2 - sx) * TAN;
      const sun = pen === WHITE ? AMBER : pen;
      body += `<g transform="translate(${f1(sx)} ${f1(sy)}) scale(.92)">${SIGNS[part](part === "evening" ? pen : sun)}</g>`;
    });
    if (ice === "over")
      body += `<path stroke="${look.strike}" stroke-width="3.5" stroke-linecap="round" d="M${f1(x + 20)} ${HEIGHT - 24}L${f1(x + DAY - 20)} 24"/>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-label="${escapeXml(alt)}"><title>${escapeXml(alt)}</title>${body}</svg>`;
}
