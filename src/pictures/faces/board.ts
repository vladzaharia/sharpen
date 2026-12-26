import {
  AMBER,
  band,
  type Club,
  edge,
  escapeXml,
  f1,
  field,
  fill,
  HEIGHT,
  INK,
  mix,
  paint,
  read,
  STUB_X,
  stub,
  ticket,
  WHITE,
  type When,
  WIDTH,
  words,
} from "../draw";
import { emptySweater, type Kit, sweater } from "./sweater";

const svg = (drawn: string, alt: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-label="${escapeXml(alt)}"><title>${escapeXml(alt)}</title>${drawn}</svg>`;

export type Duty = Pick<When, "day" | "date" | "rink" | "arena"> & {
  us: Club;
  /** "Beer", "Pucks". */
  duty: string;
  /** Who has it; an empty sweater hangs there while nobody does. */
  who?: string;
  number?: string;
  kit: Kit;
};

/** Whose turn a duty is: the amber ticket, their sweater, or the one nobody has taken yet. */
export function duty(data: Duty, alt: string) {
  return svg(
    ticket(
      field(AMBER) +
        band(262, 900, INK) +
        fill(data.duty, 268, 214, 150, 262, INK) +
        words(data.who ?? "Nobody yet", 268, 326, 46, 262, AMBER, {
          wide: 78,
        }) +
        (data.who
          ? sweater("d", data.us, data, -10, 60, 288)
          : emptySweater(-10, 60, 288, AMBER, INK, "Open")),
      stub(data, INK, AMBER),
    ),
    alt,
  );
}

export type Votes = {
  us: Club;
  /** Every answer with its votes, the winner first. */
  answers: { word: string; votes: number }[];
  /** All the votes, for the stub. */
  total: number;
};

/** A question that is over: a bar for each answer, the winner's the tallest and in the club's colour. */
export function votes(data: Votes, alt: string) {
  const u = paint(data.us);
  const quiet = mix(u.deep, WHITE, 0.2);
  const most = Math.max(1, ...data.answers.map((one) => one.votes));
  const high = data.answers.length > 1 ? 150 : 200;
  const rest = Math.min(
    104,
    (HEIGHT - 48 - high) / Math.max(1, data.answers.length - 1),
  );
  let y = 24;
  const bars = data.answers.map((one, at) => {
    const h = at ? rest - 12 : high;
    const top = y;
    y += h + 12;
    // The quiet part of a bar behind words is never as light as the words on it.
    const w = one.votes ? 20 + (one.votes / most) * 440 : 0;
    const size = at ? Math.min(34, h * 0.5) : 56;
    const base = top + h / 2 + size / 2;
    const on = at ? WHITE : read(u.field, u.deep);
    const level = { level: true, small: 18 };
    return (
      `<rect x="0" y="${f1(top)}" width="${f1(w)}" height="${f1(h)}" fill="${at ? quiet : u.field}"/>` +
      words(one.word, 26, base, size, 360, on, { ...level, wide: 80 }) +
      words(
        String(one.votes),
        at ? 524 : 444,
        base,
        size,
        90,
        at ? WHITE : on,
        { ...level, align: "end" },
      )
    );
  });
  return svg(
    ticket(
      field(u.deep) + bars.join(""),
      stub(
        {
          day: data.total === 1 ? "Vote" : "Votes",
          date: String(data.total),
          rink: "",
        },
        WHITE,
        "#0b0d10",
      ) + edge(WHITE, [STUB_X, 0], [WIDTH, 0], [WIDTH, HEIGHT]),
    ),
    alt,
  );
}

/** One place on the ice: whose it is, or nothing where it is still open. */
export type Spot = { who: string; number?: string } | null;
export type Board = Pick<When, "day" | "date"> & {
  us: Club;
  kit: Kit;
  /** Each line from wing to wing, at most four. */
  lines: Spot[][];
  /** Each defense pair. */
  pairs: Spot[][];
  goalie: Spot;
};

/** The lines as they stand on a coach's board: forwards, the pairs behind them, the goalie alone. */
export function board(data: Board, alt: string) {
  const u = paint(data.us);
  const pen = read(u.field, u.deep);
  let id = 0;
  const hung = (spot: Spot, x: number, y: number, size: number) =>
    spot
      ? sweater(
          `b${id++}`,
          data.us,
          { kit: data.kit, who: spot.who, number: spot.number },
          x,
          y,
          size,
        )
      : emptySweater(x, y, size, u.field, pen);
  const column = (
    rows: Spot[][],
    left: number,
    wide: number,
    across: number,
  ) => {
    const high = HEIGHT / Math.max(rows.length, 1);
    const size = Math.min(high - 4, (wide / across) * 1.08, 150);
    return rows
      .map((row, at) => {
        const step = Math.min(wide / across, size * 0.98);
        const from = left + (wide - step * row.length) / 2;
        return row
          .map((spot, n) =>
            hung(
              spot,
              from + n * step + (step - size) / 2,
              // The middle one stands a little ahead, as a center does.
              high * at +
                (high - size) / 2 -
                (row.length === 3 && n === 1 ? 3 : -2),
              size,
            ),
          )
          .join("");
      })
      .join("");
  };
  const c = STUB_X + (WIDTH - STUB_X) / 2 + 2;
  const over = {
    wide: 80,
    align: "middle" as const,
    level: true,
  };
  return svg(
    ticket(
      field(u.field) +
        `<path fill="${WHITE}" d="M324 0h10V${HEIGHT}h-10z"/>` +
        column(data.lines, 6, 314, 3) +
        column(data.pairs, 338, 204, 2),
      `<path fill="${u.deep}" d="M${STUB_X} 0H${WIDTH}V${HEIGHT}H${STUB_X}Z"/>` +
        words(`${data.day} ${data.date}`, c, 82, 30, 112, u.onDeep, over) +
        (data.goalie
          ? sweater(
              "g",
              data.us,
              { kit: "light", ...data.goalie },
              c - 60,
              132,
              120,
            )
          : emptySweater(c - 60, 132, 120, u.deep, u.onDeep)) +
        words("In goal", c, 316, 24, 112, u.onDeep, over),
    ),
    alt,
  );
}
