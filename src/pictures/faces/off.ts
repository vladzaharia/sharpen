import {
  AMBER,
  area,
  band,
  escapeXml,
  field,
  figures,
  HEIGHT,
  holes,
  INK,
  polygon,
  STUB_X,
  sign,
  split,
  stub,
  TAN,
  ticket,
  WIDTH,
  words,
} from "../draw";
import type { Announced } from "./announced";

const CORAL = "#ff857b";

const svg = (body: string, alt: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-label="${escapeXml(alt)}"><title>${escapeXml(alt)}</title>${body}</svg>`;

/** Grey, cut in two along a slant, with the word across the lower half. */
export function cancelled(game: Announced, alt: string) {
  const s = 232 + 40 * TAN;
  const e = 232 - (WIDTH + 40) * TAN;
  const half = (
    id: string,
    colours: { field: string; ink: string; stub: string },
    move: string,
    cut: string,
  ) =>
    `<clipPath id="${id}"><path d="${cut}"/></clipPath><g transform="${move}"><g mask="url(#h)"><g clip-path="url(#${id})">${area(colours.field, [0, -60], [STUB_X, -60], [STUB_X, HEIGHT + 60], [0, HEIGHT + 60])}${split(figures(game.time), colours.ink, colours.ink, { high: 268, y: 208, cut: 0.552, strip: null })}${stub(game, colours.stub, colours.ink)}${id === "b" ? band(232, 322, CORAL) + words("Cancelled", 42, 304, 54, 480, "#1a0403", { wide: 92 }) : ""}</g></g></g>`;
  return svg(
    `<mask id="h" maskUnits="userSpaceOnUse" x="0" y="0" width="${WIDTH}" height="${HEIGHT}"><path fill="#fff" d="M0 0H${WIDTH}V${HEIGHT}H0Z"/><g>${holes()}</g></mask>` +
      half(
        "t",
        { field: "#5b6871", ink: "#a9b5bc", stub: "#4b565e" },
        "translate(8 -14)",
        polygon([-40, -80], [WIDTH + 40, -80], [WIDTH + 40, e], [-40, s]),
      ) +
      half(
        "b",
        { field: "#3a444b", ink: "#8b98a0", stub: "#2d3438" },
        "translate(-8 12)",
        polygon(
          [-40, s],
          [WIDTH + 40, e],
          [WIDTH + 40, HEIGHT + 80],
          [-40, HEIGHT + 80],
        ),
      ),
    alt,
  );
}

/** Off for now: grey but whole, and no day on the stub. */
export function postponed(game: Announced, alt: string) {
  const ink = "#c3ccd1";
  const middle = { align: "middle" as const, level: true };
  return svg(
    ticket(
      field("#5b6871") +
        band(230, 900, "#3a444b") +
        split(figures(game.time), "#a9b5bc", "#8b98a0", { strip: AMBER }) +
        words("Postponed", 26, 252, 40, 370, INK, { wide: 88 }) +
        (game.them ? sign(game.them, 412, 144, 112) : ""),
      stub({ day: "", date: "", rink: "" } as Announced, "#4b565e", ink) +
        words("Date", 616, 200, 40, 112, ink, middle) +
        words("to come", 616, 240, 27, 112, ink, { ...middle, wide: 80 }),
    ),
    alt,
  );
}
