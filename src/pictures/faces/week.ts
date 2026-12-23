import {
  area,
  band,
  type Club,
  escapeXml,
  f1,
  field,
  HEIGHT,
  INK,
  mix,
  paint,
  polygon,
  read,
  SNOW,
  STUB_X,
  stub,
  TAN,
  ticket,
  WHITE,
  WIDTH,
  words,
} from "../draw";
import type { WeekPicture } from "../spec";
import { emptySweater, sweater } from "./sweater";

const AMBER = "#ffbd60";
/** The empty net when nobody is in goal: a frame, its mesh and the bar on the ice behind it,
 * drawn in a box of 140 by 104. */
const NET_HIGH = 92;
const NET_SCALE = NET_HIGH / 104;
const NET_WIDE = 140 * NET_SCALE;
/** Where its top stands on the strip. */
const NET_TOP = 304;
const MESH = `${[28, 49, 70, 91, 112]
  .map(
    (x) =>
      `M${x} 10Q${f1(70 + (x - 70) * 0.94)} 50 ${f1(70 + (x - 70) * 0.9)} 84`,
  )
  .join(
    "",
  )}${[26, 44, 62].map((y) => `M10 ${y}Q70 ${y + 7} 130 ${y}`).join("")}`;
/** `more` widens the lines, for the dark rim that holds the cut net on a light ground. */
const net = (x: number, color: string, more = 0) => {
  const wide = (v: number) => f1(v + (more * 2) / NET_SCALE);
  return `<g transform="translate(${f1(x)} ${NET_TOP}) scale(${NET_SCALE.toFixed(4)})" fill="none" stroke="${color}" stroke-linecap="round"><path stroke-width="${wide(10)}" d="M8 101V24Q8 8 24 8H116Q132 8 132 24V101"/><path stroke-width="${wide(6)}" d="M12 99Q30 80 70 80T128 99"/><path stroke-width="${wide(3)}" d="${MESH}"/></g>`;
};
const WIDE = 68;
const LEFT = 56;
const TOP = 92;
const FLOOR = 268;
const GAP = 7;
const SWEATER = 118;

const slab = (
  x: number,
  y: number,
  w: number,
  h: number,
  color: string,
  edge?: string,
) => {
  const rise = (w * TAN) / 2;
  return `<path fill="${color}"${edge ? ` stroke="${edge}" stroke-width="3"` : ""} d="${polygon([x, y + rise], [x + w, y - rise], [x + w, y + h - rise], [x, y + h + rise])}"/>`;
};
/** On a slab the words climb about its middle. */
const onSlab = (
  text: string,
  x: number,
  y: number,
  h: number,
  w: number,
  color: string,
  wide = 80,
) =>
  `<g transform="translate(0 ${f1(x * TAN)})">${words(text, x, y, h, w, color, { wide, align: "middle", small: 12 })}</g>`;
const middle = (i: number) => LEFT + WIDE * (i + 0.5);

/** A rink's week: a column a day, the times that are open, and who of the club meets there. */
export function week(
  of: Omit<WeekPicture, "us"> & { us: Club },
  alt: string,
): string {
  const { days, meet, us, word } = of;
  const p = paint(us);
  const dark = of.kind === "drop-in";
  const ground = dark ? p.deep : SNOW;
  const ink = dark ? SNOW : INK;
  const dim = dark ? "#a9c3d6" : "#4c6274";
  const gone = dark ? "#5f7f99" : "#a4b2bc";
  const on = dark ? INK : SNOW;
  const half = (pm: boolean) =>
    Math.max(0, ...days.map((d) => d.times.filter((t) => t.pm === pm).length));
  const am = half(false);
  const pm = half(true);
  const rows = Math.max(1, am + pm);
  const noon = am && pm ? 12 : 0;
  const h = Math.min(58, (FLOOR - TOP - noon - GAP * (rows - 1)) / rows);
  const y0 =
    TOP + Math.max(0, (FLOOR - TOP - noon - rows * (h + GAP) + GAP) / 2);
  const rowOf = (afternoon: boolean, k: number) =>
    y0 + (afternoon ? am + k : k) * (h + GAP) + (afternoon ? noon : 0);
  const places = days.map((d) => {
    const seen = [0, 0];
    return d.times.map((t) => {
      const k = seen[+t.pm] as number;
      seen[+t.pm] = k + 1;
      return rowOf(t.pm, k);
    });
  });
  const strip = of.unread ? AMBER : of.out ? "#c3ced6" : p.field;
  const onStrip = read(strip, INK, WHITE);
  let body = field(ground) + band(326, 700, strip);
  let cut = "";
  for (const m of meet) {
    const x = middle(m.on);
    const y = places[m.on]?.[m.time] ?? FLOOR;
    body += area(
      p.field,
      [x - 34, y - 3],
      [x + 34, y - 9],
      [x + 34, 330],
      [x - 34, 330],
    );
  }
  if (!word) {
    const side = (text: string, y: number) =>
      words(text, 26, y + h / 2 + 8, 15, 28, dim, {
        wide: 72,
        level: true,
        small: 11,
      });
    if (am) body += side("AM", y0);
    if (pm) body += side("PM", rowOf(true, 0));
    if (noon)
      body += `<path stroke="${dim}" stroke-width="2" opacity=".55" d="M26 ${f1(rowOf(true, 0) - noon / 2 - GAP / 2)}H${STUB_X - 20}"/>`;
  }
  // A long day has low rows; the clock stays inside its row.
  const clock = Math.min(20, h * 0.8);
  const small = Math.min(16, h * 0.8);
  days.forEach((d, i) => {
    const x = middle(i);
    if (d.today) body += slab(x - 31, 12, 62, 68, ink);
    const color = d.over ? gone : d.today ? on : ink;
    const head = { wide: 84, align: "middle", level: true } as const;
    body +=
      words(d.day, x, 37, 18, 60, color, { ...head, small: 14 }) +
      words(d.date, x, 73, 28, 60, color, head);
    const ys = places[i] as number[];
    if (d.over || word || !d.times.length) return;
    const [first, last] = [ys[0] as number, ys.at(-1) as number];
    if (d.times.length > 1 && d.times.every((t) => t.full)) {
      const top = Math.min(first, ...ys);
      const end = Math.max(last, ...ys) + h;
      body +=
        slab(x - 29, top + 1, 58, end - top - 2, ground, dim) +
        onSlab("Full", x, (top + end) / 2 + 10, 20, 54, ink);
      return;
    }
    d.times.forEach((t, k) => {
      const y = ys[k] as number;
      if (t.full)
        body +=
          slab(x - 29, y + 1.5, 58, h - 3, ground, dim) +
          (h > 44
            ? onSlab(t.at, x, y + h / 2 - 3, 16, 54, dim) +
              onSlab("Full", x, y + h / 2 + 19, 16, 52, ink)
            : onSlab("Full", x, y + (h + small) / 2, small, 52, ink));
      else if (t.goalie)
        body +=
          slab(x - 31, y, 62, h, AMBER) +
          (h > 44
            ? onSlab(t.at, x, y + h / 2 - 1, 18, 56, INK, 76) +
              onSlab("G", x, y + h / 2 + 21, 18, 56, INK)
            : onSlab(`${t.at} G`, x, y + (h + small) / 2, small, 56, INK, 72));
      else
        body +=
          slab(x - 31, y, 62, h, ink) +
          onSlab(t.at, x, y + (h + clock) / 2, clock, 56, on, 76);
    });
  });
  if (word) body += words(word, 28, 262, 40, STUB_X - 80, ink, { wide: 92 });
  // What is left of the strip for the words after everyone stands on it.
  let lo = 0;
  let hi = STUB_X - 18;
  const taken = (from: number, to: number) => {
    if ((from + to) / 2 > STUB_X / 2) hi = Math.min(hi, from);
    else lo = Math.max(lo, to);
  };
  meet.forEach((m, n) => {
    const numbers = m.numbers.slice(0, 3);
    const step = SWEATER * 0.72;
    const w = (numbers.length - 1) * step + SWEATER;
    const under = Math.max(4, Math.min(STUB_X - 22 - w, middle(m.on) - w / 2));
    // The empty net stands left of them, or right of them where that ends before the stub.
    const at =
      m.hole && under <= NET_WIDE + 30 && under + w + NET_WIDE + 16 > STUB_X
        ? NET_WIDE + 31
        : under;
    body += numbers
      .map((v, i) => sweater(`s${n}${i}`, us, v, at + i * step, 288, SWEATER))
      .reverse()
      .join("");
    taken(at, at + w);
    if (!m.hole) return;
    const gx = at > NET_WIDE + 30 ? at - NET_WIDE - 18 : at + w + 6;
    const [x0, x1] = [gx - 12, gx + NET_WIDE + 10];
    body +=
      area(
        AMBER,
        [x0, NET_TOP - x0 * TAN],
        [x1, NET_TOP - x1 * TAN],
        [x1, HEIGHT],
        [x0, HEIGHT],
      ) + net(gx, INK, 2);
    cut += net(gx, "#000");
    if (gx < at) hi = Math.min(hi, x0);
    else lo = Math.max(lo, x1 + 2);
  });
  if (of.wait !== undefined && !meet.length && !word) {
    const at =
      Math.max(66, Math.min(STUB_X - 84, middle(of.wait))) - SWEATER / 2;
    body += emptySweater(
      at,
      288,
      mix(strip, dark ? "#000000" : "#ffffff", 0.16),
      onStrip,
    );
    taken(at, at + SWEATER);
  }
  const room = hi - lo;
  const wide = { wide: 92 };
  if (room > 130) {
    if (dark || room > 420)
      body += words(
        dark ? "Drop-in" : "Stick and Puck",
        lo + 26,
        386,
        room > 420 ? 40 : 34,
        room - 44,
        onStrip,
        wide,
      );
    else
      body +=
        words("Stick", lo + 22, 362, 24, room - 34, onStrip, wide) +
        words("and Puck", lo + 22, 394, 24, room - 34, onStrip, wide);
  }
  const drawn = ticket(
    body,
    stub(
      { ...of.next, rink: of.rink },
      dark ? SNOW : p.deep,
      dark ? INK : p.onDeep,
    ),
    cut,
  );
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-label="${escapeXml(alt)}"><title>${escapeXml(alt)}</title>${drawn}</svg>`;
}
