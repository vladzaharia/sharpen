import { glance, moments } from "../web/promotion/glance";
import { band, climb, qr, SLOPE, sign, VIVID } from "../web/promotion/graphics";
import type { Phone } from "../web/promotion/steps";
import { CAP, even, fitSize, write } from "../web/promotion/type";
import { widgetSetup, widgetUrl } from "../web/promotion/widgets";

/** The widget film, one drawing for each moment of its eighteen seconds. */
export const film = { width: 1080, height: 1920, fps: 30, seconds: 18 };
const scenes = moments.length + 1;
export const scene = film.seconds / scenes;
/** Nothing moves after this much of a scene. */
export const settled = 1.1;

const FIELD = 700;
const ease = (t: number) => 1 - (1 - Math.min(1, Math.max(0, t))) ** 4;

/** Two halves of a word, cut along the line, slide until they meet. */
function cut(word: string, base: number, size: number, apart: number) {
  const middle = base - size * CAP * 0.47;
  const drawn = climb(write(word, 50, base, size, VIVID.ink));
  const half = (id: string, from: number, to: number, x: number) =>
    `<clipPath id="${id}"><path d="M-2000 ${from + 2000 * SLOPE}L3000 ${from - 3000 * SLOPE}V${to - 3000 * SLOPE}L-2000 ${to + 2000 * SLOPE}Z"/></clipPath><g transform="translate(${x} ${-x * SLOPE})"><g clip-path="url(#${id})">${drawn}</g></g>`;
  return `${half("over", -900, middle + 2, -apart)}${half("under", middle, 2400, apart)}`;
}

function moment(index: number, t: number, first: boolean) {
  const now = moments[index];
  if (!now) throw new Error("The film has no such moment.");
  const size = fitSize(now.at, 980, 590);
  const from = first ? 150 : 1200;
  const apart = from * (1 - ease(t / 0.75));
  const slide = (delay: number) => {
    const x = (first ? 110 : 1100) * (1 - ease((t - delay) / 0.8));
    return `translate(${x} ${-x * SLOPE})`;
  };
  const next = (delay: number, y: number, app: "player" | "gameday") =>
    `<g transform="${slide(delay)}">${glance(90, y, 900, 400, now[app])}</g>`;
  return `${climb(write(now.where, 58, 664 - size * CAP - 34, 96, VIVID.ink, { width: 74 }))}
    ${cut(now.at, 664, size, apart)}${next(0.08, 790, "player")}${next(0.2, 1230, "gameday")}`;
}

function setup(phone: Phone, t: number) {
  const apart = 1200 * (1 - ease(t / 0.75));
  const size = fitSize("widget", 980, 420);
  const type = { face: "body" } as const;
  let y = 860;
  const lines = [
    "Hold an empty spot on the Home Screen.",
    ...widgetSetup[phone].lines,
  ].map((line, i) => {
    const text = even(line, 880, 50, type)
      .map((part) => {
        const drawn = write(part, 90, y, 50, VIVID.white, type);
        y += 66;
        return drawn;
      })
      .join("");
    y += 34;
    return `<g transform="translate(${1000 * (1 - ease((t - 0.1 - i * 0.1) / 0.7))} 0)">${text}</g>`;
  });
  return `${climb(write("Add a", 50, 664 - size * CAP - 44, 230, VIVID.ink))}
    ${cut("widget", 640, size, apart)}${lines.join("")}
    ${qr(widgetUrl(phone), 90, 1316, 310)}
    ${write("Widget guide", 450, 1458, 64, VIVID.white, { face: "name" })}
    ${write(widgetSetup[phone].label, 450, 1518, 42, VIVID.white, type)}`;
}

export function frame(phone: Phone, index: number, t: number) {
  const { width, height } = film;
  const drawing = (i: number, at: number) =>
    `<rect width="${width}" height="${height}" fill="${VIVID.ink}"/>${band(-300, FIELD, VIVID.sharpen, width)}${i < moments.length ? moment(i, at, i === 0) : setup(phone, at)}${sign(90, 1790, 60, true).svg}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}">${drawing(index, t)}</svg>`;
}
