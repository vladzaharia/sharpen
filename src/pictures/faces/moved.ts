import {
  band,
  escapeXml,
  field,
  HEIGHT,
  INK,
  paint,
  sign,
  split,
  stub,
  ticket,
  WIDTH,
  words,
} from "../draw";
import type { Announced } from "./announced";

/** The new time across the whole face, cut by the word Moved. */
export function moved(game: Announced, alt: string) {
  const u = paint(game.us);
  const drawn = ticket(
    field(u.deep) +
      band(230, 900, u.field) +
      split(game.time.replace(/\s*[AP]M$/, ""), u.onDeep, u.ink) +
      words("Moved", 26, 252, 40, game.them ? 370 : 480, INK, { wide: 88 }) +
      (game.them ? sign(game.them, 412, 144, 112) : ""),
    stub(game, u.deep, u.onDeep),
  );
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-label="${escapeXml(alt)}"><title>${escapeXml(alt)}</title>${drawn}</svg>`;
}
