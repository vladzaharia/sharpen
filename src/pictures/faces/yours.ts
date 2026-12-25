import {
  band,
  escapeXml,
  field,
  figures,
  fill,
  HEIGHT,
  INK,
  paint,
  sign,
  stub,
  ticket,
  WHITE,
  WIDTH,
  words,
} from "../draw";
import type { Announced } from "./announced";
import { roomName } from "./night";
import { type Kit, sweater } from "./sweater";

export type Yours = Announced & {
  /** The name and number on his back; either may be missing. */
  who?: string;
  number?: string;
  /** His place: "Line 2", "In goal", "You are in". */
  word: string;
  kit: Kit;
  /** His locker room, once the rink has said; the rink stands there until then. */
  room?: string;
};

/** His own ticket: his sweater, the hour, his place, the room, the club's sign on the club's colour. */
export function yours(game: Yours, alt: string) {
  const u = paint(game.us);
  const { head, mark } = roomName(game.room ?? "");
  const where = [head, mark].filter(Boolean).join(" ") || game.rink;
  const drawn = ticket(
    field(u.field) +
      band(300, 900, u.deep) +
      fill(figures(game.time), 280, 226, 170, 250, u.ink) +
      band(252, 322, WHITE) +
      words(game.word, 280, 308, 42, 250, INK, { wide: 78 }) +
      words(where, 280, 382, 42, 146, u.onDeep, { wide: 78 }) +
      sign(game.us, 440, 290, 104) +
      sweater("s", game.us, game, -12, 54, 300),
    stub(game, u.deep, u.onDeep),
  );
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-label="${escapeXml(alt)}"><title>${escapeXml(alt)}</title>${drawn}</svg>`;
}
