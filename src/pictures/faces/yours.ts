import {
  band,
  escapeXml,
  field,
  fill,
  HEIGHT,
  INK,
  mix,
  paint,
  sign,
  stub,
  ticket,
  WHITE,
  WIDTH,
  words,
  writable,
} from "../draw";
import type { Announced } from "./announced";

export type Yours = Announced & {
  /** The name and number on his back; either may be missing. */
  who?: string;
  number?: string;
  /** His place: "Line 2", "In goal", "You are in". */
  word: string;
  kit: "dark" | "light";
};

const SHIRT =
  "M75 17Q100 23 125 17L146 25Q144 52 148 76 153 120 154 184 100 197 46 184 47 120 52 76 56 52 54 25Z";
const SLEEVE = "M144 24Q160 28 165 45L190 143 165 151 146 82Z";

/** The colours of a sweater, made from the club's two. */
type Named = Pick<Yours, "us" | "kit" | "who" | "number">;

function sweaterPaint(game: Named) {
  const p = paint(game.us);
  const deep = mix(p.deep, "#000000", 0.2);
  return game.kit === "light"
    ? {
        body: "#f1f6f8",
        yoke: p.field,
        stripe: deep,
        line: p.field,
        num: deep,
      }
    : {
        body: p.deep,
        yoke: mix(p.deep, "#000000", 0.4),
        stripe: p.field,
        line: WHITE,
        num: WHITE,
      };
}

/** His sweater from the back, with his name and number. */
export function named(game: Named, x: number, y: number, s: number) {
  const c = sweaterPaint(game);
  const seam = `fill="none" stroke="${game.kit === "light" ? "#3b4a56" : "#05090d"}" stroke-width="2.4" stroke-linejoin="round"`;
  const stripes: [string, string][] = [
    ["M136 10H180V54L146 62Z", c.yoke],
    ["M140 66 178 56 179 61 141 71Z", c.line],
    ["M148 100 190 89 191.5 95 149.5 106Z", c.line],
    ["M151 110 193 99 197 114 155 125Z", c.stripe],
    ["M156 129 198 118 199.5 124 157.5 135Z", c.line],
    ["M160 145 196 135.5 200 150 164 158Z", c.yoke],
  ];
  const sleeve = `<path d="${SLEEVE}" fill="${c.body}"/><g clip-path="url(#sleeve)">${stripes.map(([d, color]) => `<path d="${d}" fill="${color}"/>`).join("")}</g><path d="${SLEEVE}" ${seam}/>`;
  const name = writable(game.who).toUpperCase();
  const number = writable(game.number).slice(0, 2);
  const level = { level: true };
  const back =
    `<path d="M75 17Q100 23 125 17 119 29 100 29.5 81 29 75 17Z" fill="${c.stripe}"/>` +
    (name
      ? words(name, 100, number ? 65 : 98, number ? 14 : 18, 84, c.num, {
          wide: 100,
          align: "middle",
          level: true,
          small: 8,
        })
      : "") +
    (number
      ? fill(number, 62, name ? 139 : 132, name ? 66 : 74, 76, c.num, {
          ...level,
          max: 88,
        })
      : "");
  return `<g transform="translate(${x} ${y}) scale(${(s / 200).toFixed(4)})"><clipPath id="shirt"><path d="${SHIRT}"/></clipPath><clipPath id="sleeve"><path d="${SLEEVE}"/></clipPath><g>${sleeve}</g><g transform="translate(200 0) scale(-1 1)">${sleeve}</g><path d="${SHIRT}" fill="${c.body}"/><g clip-path="url(#shirt)"><g transform="translate(0 -11)"><path d="M40 0H160V43Q130 52 100 52 70 52 40 43Z" fill="${c.yoke}"/><path d="M40 43Q70 52 100 52T160 43V47.5Q130 56.5 100 56.5T40 47.5Z" fill="${c.line}"/></g><path d="M40 146Q100 160 160 146V151Q100 165 40 151Z" fill="${c.line}"/><path d="M40 154.5Q100 168.5 160 154.5V167Q100 181 40 167Z" fill="${c.stripe}"/><path d="M40 170.5Q100 184.5 160 170.5V175.5Q100 189.5 40 175.5Z" fill="${c.line}"/><path d="M146 40Q137 96 146 150L140 200H170V40Z" fill="#05090d" opacity=".2"/></g>${back}<path d="${SHIRT}" ${seam}/></g>`;
}

/** His sweater alone, the thumbnail of his profile. */
export function sweaterBack(game: Named, alt: string) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200" viewBox="0 0 200 200" role="img" aria-label="${escapeXml(alt)}"><title>${escapeXml(alt)}</title>${named(game, 0, 0, 200)}</svg>`;
}

/** His own ticket: his sweater, the hour, his place, the rink, the club's sign on the club's colour. */
export function yours(game: Yours, alt: string) {
  const u = paint(game.us);
  const drawn = ticket(
    field(u.field) +
      band(300, 900, u.deep) +
      fill(game.time, 280, 226, 170, 250, u.ink) +
      band(252, 322, WHITE) +
      words(game.word, 280, 308, 42, 250, INK, { wide: 78 }) +
      words(game.rink, 280, 382, 42, 146, u.onDeep, { wide: 78 }) +
      sign(game.us, 440, 290, 104) +
      named(game, -12, 54, 300),
    stub(game, u.deep, u.onDeep),
  );
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-label="${escapeXml(alt)}"><title>${escapeXml(alt)}</title>${drawn}</svg>`;
}
