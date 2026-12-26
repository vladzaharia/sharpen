import {
  AMBER,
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
import { NET_WIDTH, net } from "./net";
import { emptySweater, sweater } from "./sweater";

const NET_HIGH = 92;
const NET_WIDE = NET_HIGH * NET_WIDTH;
/** Where the empty net's top stands on the strip. */
const NET_TOP = 304;
const LEFT = 54;
const RIGHT = STUB_X - 14;
/** A day without times keeps a narrow place, and the others share the rest. */
const NARROW = 54;
const BROAD = 96;
const TOP = 92;
const FLOOR = 270;
/** The figure of a day in a week with more times than fit. */
const COUNT = 96;
const COUNT_HIGH = 84;
const GAP = 6;
/** More rows than this leave no time large enough to read on a phone. */
const ROWS = 4;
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

/** A rink's week: a column a day, the times that are open, and who of the club meets there. */
export function week(
  of: Omit<WeekPicture, "us"> & { us: Club },
  alt: string,
): string {
  const { days, meet, us, word } = of;
  const p = paint(us);
  const quiet = (d: (typeof days)[number]) =>
    !!word || d.over || !d.times.length;
  const busy = days.filter((d) => !quiet(d)).length;
  const broad = busy
    ? Math.min(BROAD, (RIGHT - LEFT - NARROW * (days.length - busy)) / busy)
    : 0;
  const narrow =
    (RIGHT - LEFT - broad * busy) / Math.max(1, days.length - busy);
  const wides = days.map((d) => (quiet(d) ? narrow : broad));
  const middle = (i: number) =>
    LEFT +
    wides.slice(0, i).reduce((sum, w) => sum + w, 0) +
    (wides[i] as number) / 2;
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
  const many = rows > ROWS && !!of.soon;
  const noon = am && pm ? 10 : 0;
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
    if (many) break;
    const y = places[m.on]?.[m.time] ?? FLOOR;
    const side = (wides[m.on] as number) / 2;
    body += area(
      p.field,
      [x - side, y - 2],
      [x + side, y - 8],
      [x + side, 330],
      [x - side, 330],
    );
  }
  if (!word && !many) {
    const side = (text: string, y: number) =>
      words(text, 16, y + h / 2 + 9, 18, 30, dim, {
        wide: 72,
        level: true,
        small: 14,
      });
    if (am) body += side("AM", y0);
    if (pm) body += side("PM", rowOf(true, 0));
    if (noon)
      body += `<path stroke="${dim}" stroke-width="2" opacity=".55" d="M16 ${f1(rowOf(true, 0) - noon / 2 - GAP / 2)}H${STUB_X - 20}"/>`;
  }
  // A long day has low rows; the clock stays inside its row.
  const clock = Math.min(27, h * 0.76);
  const small = Math.min(22, h * 0.7);
  days.forEach((d, i) => {
    const x = middle(i);
    const all = wides[i] as number;
    const w = all - 6;
    const room = w - 4;
    const mark = Math.min(64, all);
    if (d.today) body += slab(x - mark / 2, 12, mark, 68, ink);
    const color = d.over ? gone : d.today ? on : ink;
    const head = { wide: 84, align: "middle", level: true } as const;
    body +=
      words(d.day, x, 37, 18, Math.min(all, 64) - 14, color, {
        ...head,
        small: 13,
      }) + words(d.date, x, 73, 28, Math.min(all, 64) - 16, color, head);
    const ys = places[i] as number[];
    if (quiet(d)) return;
    const full = d.times.every((t) => t.full);
    if (many) {
      // A day of a long week says how many times it has.
      const meets = meet.some((m) => m.on === i);
      const own = meets && !full;
      const count = String(d.times.filter((t) => !t.full).length);
      body += full
        ? slab(x - w / 2 + 1, COUNT + 1, w - 2, COUNT_HIGH - 2, ground, dim) +
          onSlab("Full", x, COUNT + COUNT_HIGH / 2 + 11, 22, room, ink)
        : slab(x - w / 2, COUNT, w, COUNT_HIGH, own ? p.field : ink) +
          onSlab(
            count,
            x,
            COUNT + COUNT_HIGH / 2 + 21,
            42,
            room,
            own ? read(p.field, INK, WHITE) : on,
            90,
          );
      return;
    }
    const [first, last] = [ys[0] as number, ys.at(-1) as number];
    if (d.times.length > 1 && full) {
      const top = Math.min(first, ...ys);
      const end = Math.max(last, ...ys) + h;
      body +=
        slab(x - w / 2 + 2, top + 1, w - 4, end - top - 2, ground, dim) +
        onSlab("Full", x, (top + end) / 2 + 12, 24, room, ink);
      return;
    }
    d.times.forEach((t, k) => {
      const y = ys[k] as number;
      if (t.full)
        body +=
          slab(x - w / 2 + 2, y + 1.5, w - 4, h - 3, ground, dim) +
          (h > 52
            ? onSlab(t.at, x, y + h / 2 - 4, 20, room - 4, dim) +
              onSlab("Full", x, y + h / 2 + 21, 20, room - 4, ink)
            : onSlab("Full", x, y + (h + small) / 2, small, room - 4, ink));
      else if (t.goalie)
        body +=
          slab(x - w / 2, y, w, h, AMBER) +
          (h > 52
            ? onSlab(t.at, x, y + h / 2 - 2, 22, room, INK, 76) +
              onSlab("G", x, y + h / 2 + 24, 20, room, INK)
            : onSlab(
                `${t.at} G`,
                x,
                y + (h + small) / 2,
                small,
                room,
                INK,
                72,
              ));
      else
        body +=
          slab(x - w / 2, y, w, h, ink) +
          onSlab(t.at, x, y + (h + clock) / 2, clock, room, on, 76);
    });
  });
  if (many && of.soon)
    body += words(of.soon, 24, 284, 56, STUB_X - 60, ink, { wide: 100 });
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
      .map((v, i) =>
        sweater(`s${n}${i}`, us, { number: v }, at + i * step, 288, SWEATER),
      )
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
      ) + net(gx, NET_TOP, NET_HIGH, INK, 2);
    cut += net(gx, NET_TOP, NET_HIGH, "#000");
    if (gx < at) hi = Math.min(hi, x0);
    else lo = Math.max(lo, x1 + 2);
  });
  if (of.wait !== undefined && !meet.length && !word) {
    const at =
      Math.max(66, Math.min(STUB_X - 84, middle(of.wait))) - SWEATER / 2;
    body += emptySweater(
      at,
      288,
      SWEATER,
      mix(strip, dark ? "#000000" : "#ffffff", 0.16),
      onStrip,
      "You",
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
