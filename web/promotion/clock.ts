import { climb, SLOPE } from "./graphics";
import { CAP, fitSize, fitWidth, measure, NARROW, WIDE, write } from "./type";

/* The campaign's picture: what time it is, cut by the line that says why. */

export type Clock = {
  time: string;
  say: string;
  /** Figures, and the words in the cut. */
  figures: string;
  words: string;
};
export type Field = {
  left: number;
  right: number;
  /** The first line the art may touch at its right edge. */
  top: number;
  /** The lowest line on the slope, measured where it meets the left edge. */
  bottom: number;
};

const box = (x: number, y: number, width: number, height: number) =>
  height > 0
    ? `<path d="M${x.toFixed(1)} ${y.toFixed(1)}h${width.toFixed(1)}v${height.toFixed(1)}h${(-width).toFixed(1)}z"/>`
    : "";

function line(say: string, room: number, most: number) {
  const size = fitSize(say, room, most / CAP);
  const width = size < most / CAP ? NARROW : fitWidth(say, room, size);
  const cap = size * CAP;
  const tail = /[gjpqy,]/.test(say) ? size * 0.17 : 0;
  return { size, width, cap, strip: cap * 1.72 + tail * 0.8 };
}

/** Hour over minutes, for a sheet that stands. */
export function tall(clock: Clock, { left, right, top, bottom }: Field) {
  const [hour = "", minute = ""] = clock.time.split(":");
  const room = right - left;
  const gap = room * 0.029;
  const from = top + SLOPE * right;
  const say = line(clock.say, room, room * 0.13);
  const figures = bottom - from - say.strip;
  const low = /^(40|45|14)$/.test(minute) ? 0.012 : 0.085;
  const over = from + figures * 0.47;
  const under = over + say.strip;
  const high = (figures * 0.47) / 0.915 / 0.7;
  const wide = (figures * 0.53) / (1 - low) / 0.7;
  const natural = measure(hour, high, { width: WIDE });
  const column = Math.max(high * 0.205, room - gap * 1.25 - natural);
  const hours = room - gap * 1.25 - column;
  const base = from + high * 0.7;
  const x = left + hours;
  const roomy = column > high * 0.36;
  const letter = roomy ? (over - from - high * 0.012 - gap * 1.1) / 2 : 0;
  const pm = roomy
    ? Math.min(
        column - high * 0.205 - gap * 1.1,
        measure("M", letter / CAP, { width: WIDE }),
      )
    : 0;
  const dots = roomy ? Math.min(column - pm - gap * 2.2, high * 0.275) : column;
  const dot = roomy ? x + (column + gap * 1.25 - pm - dots) / 2 : right - dots;
  const upper = roomy ? 0.56 : 0.523;
  const small = (high * 0.132) / CAP;
  const first = from + high * 0.012 + letter;
  const letters = roomy
    ? write("P", right - pm, first, letter / CAP, clock.figures, {
        width: WIDE,
        room: pm * 0.93,
      }) +
      write("M", right - pm, over, letter / CAP, clock.figures, {
        width: WIDE,
        room: pm,
      })
    : write("PM", right - dots, from + small * CAP, small, clock.figures, {
        width: fitWidth("PM", dots, small),
        room: dots,
      });
  const row = (value: string, size: number, width: number) => ({
    width: fitWidth(value, width, size),
    room: width,
  });
  // Each row is cut where the line runs: the hour's foot and the minutes' head.
  return `<clipPath id="hour"><path d="M-99-999H9999V${over.toFixed(1)}H-99z"/></clipPath><clipPath id="minutes"><path d="M-99 ${under.toFixed(1)}H9999V9999H-99z"/></clipPath>${climb(
    `<g clip-path="url(#hour)">${write(hour, left, base, high, clock.figures, row(hour, high, hours))}<g fill="${clock.figures}">${box(dot, base - high * upper, dots, high * (upper - 0.352))}${box(dot, base - high * 0.205, dots, Math.min(high * 0.205, over - base + high * 0.205))}</g>${letters}</g>
    <g clip-path="url(#minutes)">${write(minute, left, bottom, wide, clock.figures, row(minute, wide, room))}</g>
    ${write(clock.say, left, over + say.cap * 1.36, say.size, clock.words, { width: say.width, room })}`,
  )}`;
}

/** The whole time in one row, for a square or a card. */
export function flat(clock: Clock, { left, right, top, bottom }: Field) {
  const [hour = "", minute = ""] = clock.time.split(":");
  const room = right - left;
  const from = top + SLOPE * right;
  const height = bottom - from;
  const parts = (size: number, width: number) => {
    const gap = size * 0.035;
    const dots = size * 0.15;
    const hours = measure(hour, size, { width });
    const minutes = measure(minute, size, { width });
    return { gap, dots, hours, total: hours + minutes + dots + gap * 2 };
  };
  // The figures take the width first, then as much height as the line leaves.
  let size = (height * 0.8) / 0.7;
  if (parts(size, NARROW).total > room)
    size *= room / parts(size, NARROW).total;
  let axis = NARROW;
  while (axis < WIDE && parts(size, axis + 1).total <= room) axis += 1;
  const say = line(
    clock.say,
    room,
    Math.min((height - size * 0.7) / 1.72, size * 0.28),
  );
  const { gap, dots, hours, total } = parts(size, axis);
  const fit = room / total;
  const spare = height - size * 0.7 - say.strip;
  const start = from + Math.max(0, spare / 2);
  const over = start + size * 0.7 * 0.66;
  const under = over + say.strip;
  const base = start + size * 0.7;
  const dot = left + (hours + gap) * fit;
  const minutes = left + (hours + gap * 2 + dots) * fit;
  const time = (y: number) =>
    `${write(hour, left, y, size, clock.figures, { width: axis, room: hours * fit })}<g fill="${clock.figures}">${box(dot, y - size * 0.56, dots * fit, size * 0.17)}${box(dot, y - size * 0.17, dots * fit, size * 0.17)}</g>${write(minute, minutes, y, size, clock.figures, { width: axis, room: right - minutes })}`;
  return `<clipPath id="over"><path d="M-99-999H9999V${over.toFixed(1)}H-99z"/></clipPath><clipPath id="under"><path d="M-99 ${under.toFixed(1)}H9999V9999H-99z"/></clipPath>${climb(
    `<g clip-path="url(#over)">${time(base)}</g><g clip-path="url(#under)">${time(base + say.strip)}</g>${write(clock.say, left, over + say.cap * 1.36, say.size, clock.words, { width: say.width, room })}`,
  )}`;
}
