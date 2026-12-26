import type { Club } from "../draw";
import {
  band,
  edge,
  escapeXml,
  f1,
  field,
  fill,
  HEIGHT,
  paint,
  STUB_X,
  stub,
  TAN,
  ticket,
  WHITE,
  WIDTH,
  words,
} from "../draw";
import { sweater } from "./sweater";

export type Season = {
  us: Club;
  who: string;
  number: string;
  kit: "dark" | "light";
  /** "16", or ".921". */
  big: string;
  /** "points", or "saved". */
  word: string;
  /** One mark for each game, oldest first: a skater's points, a goalie's goals against. */
  games: number[];
  /** Games played: the stub's count. */
  played: number;
  /** Games of the season still to come. */
  toCome: number;
  season: string;
};

/** A mark for each game on the ice line: a taller one for a night that scored. */
function marks(data: Season, ink: string) {
  const count = data.games.length + data.toCome;
  const step = Math.min(27, 508 / Math.max(count, 1));
  const w = Math.min(15, step * 0.66);
  const up = Math.min(15, 45 / Math.max(1, ...data.games));
  const at = (i: number) => {
    const x = 26 + i * step;
    return { x, y: 393 - x * TAN };
  };
  const played = data.games.map((points, i) => {
    const { x, y } = at(i);
    const h = w + points * up;
    return `<rect x="${f1(x)}" y="${f1(y - h)}" width="${f1(w)}" height="${f1(h)}" rx="${f1(w / 2)}" fill="${ink}"/>`;
  });
  for (let i = 0; i < data.toCome; i += 1) {
    const { x, y } = at(data.games.length + i);
    played.push(
      `<circle cx="${f1(x + w / 2)}" cy="${f1(y - w / 2)}" r="${f1(w / 2 - 1.5)}" fill="none" stroke="${ink}" stroke-width="2.4" opacity=".55"/>`,
    );
  }
  return played.join("");
}

/** His season: his sweater, the figure that counts, and a mark for every game. */
export function season(data: Season, alt: string) {
  const u = paint(data.us);
  const { played } = data;
  const drawn = ticket(
    field(u.field) +
      band(256, 326, u.deep) +
      band(326, 900, WHITE) +
      fill(data.big, 280, 232, 176, 250, u.ink) +
      words(data.word, 280, 312, 42, 250, u.onDeep, { wide: 90 }) +
      sweater("s", data.us, data, 0, 26, 262) +
      (data.games.length ? marks(data, u.deep) : "") +
      edge(WHITE, [0, 326], [0, HEIGHT], [STUB_X, HEIGHT]),
    stub(
      {
        day: played === 1 ? "Game" : "Games",
        date: String(played),
        rink: data.season,
      },
      u.deep,
      u.onDeep,
    ),
  );
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-label="${escapeXml(alt)}"><title>${escapeXml(alt)}</title>${drawn}</svg>`;
}
