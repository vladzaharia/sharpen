import {
  band,
  beside,
  edge,
  escapeXml,
  field,
  HEIGHT,
  INK,
  paint,
  read,
  STUB_X,
  sign,
  split,
  stub,
  torn,
  WHITE,
  WIDTH,
  words,
} from "../draw";
import type { Night } from "./night";

export type Final = Night & {
  ours: number;
  theirs: number;
  how?: "overtime" | "shootout";
};

/** The result, its stub torn as far as `at` says: the strip lies where the score puts it, what is above it is ours and what is below theirs. */
export function final(game: Final, alt: string, at = 1) {
  const { ours, theirs } = game;
  const u = paint(game.us);
  const tie = ours === theirs;
  const word =
    (tie ? "Tied" : ours > theirs ? "Won" : "Lost") +
    (game.how ? ` ${game.how}` : "");
  const part = ours + theirs ? ours / (ours + theirs) : 0.5;
  const cut = Math.min(0.76, Math.max(0.24, part));
  const high = 236;
  const y = 70 + high * cut + (cut - 0.5) * 34;
  const low = game.them ? beside(game.them, game.us, u.field) : u.deep;
  const lowInk = read(low, game.them && paint(game.them).ink, INK, WHITE);
  const winner = ours > theirs ? game.us : game.them;
  const body =
    field(u.field) +
    band(y + 30, 900, low) +
    split(`${ours}–${theirs}`, u.ink, lowInk, {
      high,
      y,
      cut,
      w: tie ? 500 : 356,
    }) +
    words(word, 26, y + 52, 40, tie ? 490 : 322, INK, { wide: 88 }) +
    (tie || !winner
      ? ""
      : sign(winner, 362, Math.min(236, Math.max(24, y - 88)), 160)) +
    edge(low, [0, y + 30], [0, HEIGHT], [STUB_X, HEIGHT]);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-label="${escapeXml(alt)}"><title>${escapeXml(alt)}</title>${torn(body, stub(game, u.deep, u.onDeep), at)}</svg>`;
}
