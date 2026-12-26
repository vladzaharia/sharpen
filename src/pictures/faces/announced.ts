import {
  area,
  band,
  beside,
  type Club,
  edge,
  escapeXml,
  field,
  fill,
  HEIGHT,
  INK,
  paint,
  read,
  SNOW,
  STUB_X,
  shows,
  sign,
  stub,
  ticket,
  WHITE,
  type When,
  WIDTH,
  words,
} from "../draw";

export type Announced = When & {
  us: Club;
  /** Missing for a practice or another game without a second club. */
  them?: Club;
  /** What it is, when there is no other club. */
  what?: string;
};

/** Both clubs and the time. Without another club: our sign alone and what it is. */
export function announced(game: Announced, alt: string) {
  const u = paint(game.us);
  const mine = shows(game.us, [u.deep, u.field, SNOW]);
  const other = game.them && beside(game.them, game.us, mine);
  const body = game.them
    ? area(mine, [0, 0], [316, 0], [264, HEIGHT], [0, HEIGHT]) +
      area(
        other as string,
        [316, 0],
        [STUB_X, 0],
        [STUB_X, HEIGHT],
        [264, HEIGHT],
      ) +
      sign(game.us, 14, 12, 262) +
      sign(game.them, 296, 4, 246)
    : field(mine) +
      sign(game.us, 14, 12, 262) +
      words(
        game.what ?? "Practice",
        292,
        196,
        52,
        236,
        read(mine, u.field, WHITE),
        {
          wide: 92,
        },
      );
  const drawn = ticket(
    body +
      band(302, 500, WHITE) +
      fill(game.time, 26, 406, 82, 496, INK) +
      edge(mine, [316, 0], [0, 0], [0, 302]) +
      edge(other ?? mine, [316, 0], [STUB_X, 0]) +
      edge(WHITE, [0, 302], [0, HEIGHT], [STUB_X, HEIGHT]),
    stub(game, u.deep, u.onDeep),
  );
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-label="${escapeXml(alt)}"><title>${escapeXml(alt)}</title>${drawn}</svg>`;
}
