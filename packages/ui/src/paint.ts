import type { CSSProperties } from "react";
import {
  contrast,
  contrastingInk,
  isColor,
  mix,
  palette,
  readable,
} from "./palette.ts";
import { colors as foregrounds, type NamedPaint } from "./tokens.ts";

/** The names of paint. An app adds its own with `declare module` and brings
 * the colors in its style sheet, under `[data-paint="its name"]`. */
export interface PaintNames extends Record<NamedPaint, true> {
  /** The one a wait has before the style sheet of the app that brings its own has come. */
  teal: true;
}

/** A name, or a team's hex with its second color, which is the ink on it.
 * `deep` is that team's dark companion. */
export type Paint =
  keyof PaintNames | { team: string; second?: string; deep?: boolean };
export type PaintColors = Record<
  | "paint"
  | "ink"
  | "deep"
  | "dim"
  | "on"
  | "onInk"
  | "off"
  | "offInk"
  | "held"
  | "edge"
  | "focus"
  | "solidEdge"
  | "solidRim"
  | "solidSeam",
  string
>;

const TEXT = 4.5;
/** Two colors this far apart are told from one another, as edges are. */
const APART = 3;
const WHITE = "#ffffff";
const BLACK = "#000000";
/** White on the approved dark companion, #12355f. */
const DEEP = 12.3;
/** From #7fd6f7 to the approved ink on its companion, #d3f1ff. */
const TINT = 0.66;

/** The second color, or the shade of it that can be read here, as long as that
 * still looks like it. */
function inkOn(paint: string, second?: string) {
  const end = contrastingInk(paint) === "#fff" ? WHITE : BLACK;
  if (!isColor(second)) return end;
  const shade = readable(second, paint, end, TEXT);
  return contrast(shade, second) < APART ? shade : end;
}

/** Every color a field of this paint needs. The field itself never changes. */
export function paintColors(paint: string, second?: string): PaintColors {
  const edge = palette(paint)["--primary-edge"];
  const text = inkOn(paint, second);
  // Off is a shade towards the ink. On a middle tone that costs the text its
  // contrast, so there it is a shade away from it.
  const shade = mix(paint, text, 0.2);
  const away = contrast(paint, WHITE) < contrast(text, WHITE) ? WHITE : BLACK;
  const off = contrast(shade, text) >= TEXT ? shade : mix(paint, away, 0.2);
  const dark = isColor(second) && contrast(second, foregrounds.snow) >= TEXT;
  // A control here has a black body. Where black is lost in the field, a line
  // of snow closes it, and what is pressed in it stands back by that much more.
  const seen = contrast(BLACK, paint) >= APART;
  return {
    paint,
    ink: text,
    deep: dark ? second : readable(paint, WHITE, BLACK, DEEP),
    dim: readable(mix(text, paint, 0.28), paint, text, TEXT),
    on: text,
    // Words on black are white, never the team's color.
    onInk: contrast(text, WHITE) >= TEXT ? WHITE : paint,
    off,
    offInk: text,
    held: paint,
    edge,
    focus: text,
    solidEdge: seen ? BLACK : foregrounds.snow,
    solidRim: seen ? "4px" : "6px",
    solidSeam: seen ? paint : foregrounds.snow,
  };
}

/** The app's own field: what is switched on carries white, not the accent. */
export function accentColors(paint: string, second?: string): PaintColors {
  const colors = paintColors(paint, second);
  return contrast(colors.on, WHITE) >= TEXT
    ? { ...colors, onInk: WHITE }
    : colors;
}

const suffixes = {
  paint: "",
  ink: "-ink",
  dim: "-dim",
  on: "-on",
  onInk: "-on-ink",
  off: "-off",
  offInk: "-off-ink",
  held: "-held",
  edge: "-edge",
  focus: "-focus",
  solidEdge: "-solid-edge",
  solidRim: "-solid-rim",
  solidSeam: "-solid-seam",
} as const satisfies Partial<Record<keyof PaintColors, string>>;

/** The custom properties the generated rules read. */
export function paintVariables(colors: PaintColors, name = "--paint") {
  return Object.fromEntries(
    (Object.keys(suffixes) as (keyof typeof suffixes)[]).map((key) => [
      `${name}${suffixes[key]}`,
      colors[key],
    ]),
  );
}

export function paintProps(
  paint: Paint,
  quiet?: boolean,
): { "data-paint": string; "data-quiet"?: ""; style?: CSSProperties } {
  const hush = quiet ? { "data-quiet": "" as const } : {};
  if (typeof paint === "string") return { "data-paint": paint, ...hush };
  const team = paintColors(paint.team, paint.second);
  return {
    "data-paint": "team",
    ...hush,
    // React's CSSProperties does not declare CSS custom properties.
    style: paintVariables(
      paint.deep ? paintColors(team.deep, mix(paint.team, WHITE, TINT)) : team,
    ) as CSSProperties,
  };
}
