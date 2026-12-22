import type { CSSProperties } from "react";
import { contrast, contrastingInk, mix, palette, readable } from "./palette.ts";
import type { NamedPaint } from "./tokens.ts";

/** A name, or a team's hex. `deep` is that team's dark companion. */
export type Paint = NamedPaint | { team: string; deep?: boolean };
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
  | "focus",
  string
>;

const TEXT = 4.5;
const WHITE = "#ffffff";
const BLACK = "#000000";
/** White on the approved dark companion, #12355f. */
const DEEP = 12.3;

/** Every color a field of this paint needs. The field itself never changes;
 * an ink that cannot be read on it gives way to black or white. */
export function paintColors(paint: string, ink?: string): PaintColors {
  const edge = palette(paint)["--primary-edge"];
  const text =
    ink && contrast(paint, ink) >= TEXT
      ? ink
      : contrastingInk(paint) === "#fff"
        ? WHITE
        : BLACK;
  // Off is a shade towards the ink. On a middle tone that costs the text its
  // contrast, so there it is a shade away from it.
  const shade = mix(paint, text, 0.2);
  const off =
    contrast(shade, text) >= TEXT
      ? shade
      : mix(paint, contrastingInk(text) === "#fff" ? WHITE : BLACK, 0.2);
  return {
    paint,
    ink: text,
    deep: readable(paint, WHITE, BLACK, DEEP),
    dim: readable(mix(text, paint, 0.28), paint, text, TEXT),
    on: text,
    onInk: paint,
    off,
    offInk: text,
    held: paint,
    edge,
    focus: text,
  };
}

/** The app's own field: what is switched on carries white, not the accent. */
export function accentColors(paint: string, ink?: string): PaintColors {
  const colors = paintColors(paint, ink);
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
  const team = paintColors(paint.team);
  return {
    "data-paint": "team",
    ...hush,
    // React's CSSProperties does not declare CSS custom properties.
    style: paintVariables(
      paint.deep ? paintColors(team.deep) : team,
    ) as CSSProperties,
  };
}
