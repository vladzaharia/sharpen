import { flat } from "./clock";
import {
  clean,
  codes,
  codesWidth,
  type Data,
  products,
  sheet,
  sign,
  VIVID,
} from "./graphics";
import { times } from "./posters";
import { fitSize, write } from "./type";

type Card = Data & { app: "player" | "gameday" };

/** A card of 3½ by 2 inches. Its field runs 40 units past the trim. */
export function card({ app, team, links }: Card) {
  const look = times.poster[app];
  const onInk = look.field === VIVID.ink;
  const color = onInk ? VIVID.white : VIVID.ink;
  const { name, audience } = products[app];
  const side = links.length === 1 ? 300 : 224;
  const block = codesWidth(links.length, side);
  const right = 1010;
  const left = right - block;
  const cap = 38;
  const base = 556;
  const club = clean(team);
  const who = `${name} for ${audience.toLowerCase()}`;
  const room = Math.max(block, 420);
  return sheet(
    `${look.time} PM. ${look.say} ${who}${club ? `. ${club}` : ""}`,
    1050,
    600,
    look.field,
    `${flat(look, { left: 40, right: left - 40, top: 34, bottom: 485.5 })}
    ${codes(links, { right, top: 44, side, size: 30, ink: color })}
    ${sign(40, base, cap, onInk).svg}
    ${club ? write(club, right, base - 42, fitSize(club, room, 36, { face: "name" }), color, { face: "name", align: "end" }) : ""}
    ${write(who, right, base, fitSize(who, room, 27, { face: "body" }), color, { face: "body", align: "end" })}`,
    { bleed: 40 },
  );
}
