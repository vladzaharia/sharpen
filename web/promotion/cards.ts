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
  const who = `${name} for ${audience.replace("Players", "players")}`;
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

/** The page a printer cuts ten cards from, in points, as the PDF lays it out. */
export function cardSheet(svg: string, paper: "letter" | "a4") {
  const [width, height] =
    paper === "a4" ? [(210 * 72) / 25.4, (297 * 72) / 25.4] : [612, 792];
  const left = (width - 504) / 2;
  const top = (height - 720) / 2;
  const cells = Array.from(
    { length: 10 },
    (_, i) =>
      `<use href="#card" x="${left + (i % 2) * 252}" y="${top + Math.floor(i / 2) * 144}"/>`,
  );
  const across = [0, 1, 2, 3, 4, 5].flatMap((row) => {
    const y = top + row * 144;
    return [`M${left - 3} ${y}h-9`, `M${left + 507} ${y}h9`];
  });
  const down = [0, 1, 2].flatMap((col) => {
    const x = left + col * 252;
    return [`M${x} ${top - 3}v-9`, `M${x} ${top + 723}v9`];
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}"><defs>${svg.replace(
    /<svg\b[^>]*>/,
    '<svg id="card" viewBox="0 0 1050 600" width="252" height="144">',
  )}</defs><path fill="#fff" d="M0 0h${width}v${height}H0z"/>${cells.join("")}<path stroke="#737373" stroke-width=".5" d="${[...across, ...down].join("")}"/></svg>`;
}
