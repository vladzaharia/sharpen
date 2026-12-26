import {
  band,
  edge,
  escapeXml,
  field,
  figures,
  HEIGHT,
  INK,
  paint,
  STUB_X,
  sign,
  split,
  stub,
  ticket,
  WHITE,
  WIDTH,
  words,
  writable,
} from "../draw";
import type { Announced } from "./announced";

/** A name is not cut: it stands whole on the field, on two lines when it is long. */
function named(
  u: ReturnType<typeof paint>,
  big: string,
  them: Announced["them"],
) {
  const parts = writable(big).split(" ");
  const half = Math.ceil(parts.length / 2);
  const line = (text: string, y: number, high: number) =>
    words(text, 26, y, high, 496, u.ink, { wide: 100 });
  return (
    field(u.field) +
    band(338, 900, WHITE) +
    (big.length > 8 && parts.length > 1
      ? line(parts.slice(0, half).join(" "), 168, 100) +
        line(parts.slice(half).join(" "), 304, 100)
      : line(big, 262, 150)) +
    words("Moved", 26, 396, 40, 370, INK, { wide: 88 }) +
    (them ? sign(them, 412, 276, 112) : "") +
    edge(WHITE, [0, 338], [0, HEIGHT], [STUB_X, HEIGHT])
  );
}

/** The new time across the whole face, cut by the word Moved. */
export function moved(game: Announced & { big?: string }, alt: string) {
  const u = paint(game.us);
  const drawn = ticket(
    game.big
      ? named(u, game.big, game.them)
      : field(u.deep) +
          band(230, 900, u.field) +
          split(figures(game.time), u.onDeep, u.ink) +
          words("Moved", 26, 252, 40, game.them ? 370 : 480, INK, {
            wide: 88,
          }) +
          (game.them ? sign(game.them, 412, 144, 112) : ""),
    stub(game, u.deep, u.onDeep),
  );
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-label="${escapeXml(alt)}"><title>${escapeXml(alt)}</title>${drawn}</svg>`;
}
