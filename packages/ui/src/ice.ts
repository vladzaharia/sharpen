import { contrast, contrastingInk, isColor, mix, readable } from "./palette.ts";
import { colors } from "./tokens.ts";

/** The ice is painted in the same colors everywhere. No theme reaches a line. */
export const ICE = {
  sheet: "#f8fbfc",
  ink: "#04182e",
  red: "#cf1f32",
  blue: "#1c50a8",
  crease: "#a7d8f2",
  net: "#5d6a72",
  boards: "#7e95a4",
  /** Said on the dark ink. */
  open: "#ffbd60",
} as const;

/** The cloth and the trim of one sweater, as six-digit hex. */
export type SweaterColors = { primary: string; secondary: string };
export type SweaterKit = Record<
  "body" | "yoke" | "stripe" | "line" | "number" | "rim",
  string
>;

const WHITE = "#ffffff";
const BLACK = "#000000";
/** A number can be read across a rink, a band only has to be seen. */
const READ = 4.5;
const SEEN = 1.5;

/** What is sewn from two colors. The cloth is never changed. Everything on it
 * is moved until it can be told from the cloth, for a white pair too. */
export function sweaterKit({
  primary,
  secondary,
}: Partial<SweaterColors> = {}): SweaterKit {
  const body = isColor(primary) ? primary : mix(BLACK, WHITE, 0.14);
  const trim = isColor(secondary) ? secondary : WHITE;
  const light = contrastingInk(body) === "#000";
  const end = light ? BLACK : WHITE;
  const stripe = readable(trim, body, end, SEEN);
  // Pale cloth wears its trim on the shoulders, dark cloth a shade of itself.
  const yoke = light ? stripe : mix(body, BLACK, 0.42);
  const pale = contrast(stripe, WHITE) < SEEN;
  const line = light
    ? readable(mix(stripe, body, 0.5), body, end, SEEN)
    : pale
      ? mix(body, stripe, 0.45)
      : WHITE;
  const number = light
    ? contrast(trim, body) >= READ
      ? trim
      : mix(BLACK, body, 0.08)
    : pale && contrast(stripe, body) >= READ
      ? stripe
      : WHITE;
  return {
    body,
    yoke,
    stripe,
    line,
    number,
    rim: light ? WHITE : mix(body, BLACK, 0.5),
  };
}

export const rinkPositions = ["LW", "C", "RW", "LD", "RD", "G"] as const;
export type RinkPosition = (typeof rinkPositions)[number];
const names: Record<RinkPosition, string> = {
  LW: "Left wing",
  C: "Center",
  RW: "Right wing",
  LD: "Left defense",
  RD: "Right defense",
  G: "Goalie",
};
export const rinkPositionName = (position: RinkPosition) => names[position];

/** White is written on both halves of a face-off, so a team in a light color
 * wears its other one there, and a team that has none wears a deeper shade. */
export function faceColor({
  team,
  second,
}: {
  team: string;
  second?: string;
}): string {
  const own = [team, second].filter(isColor);
  return (
    own.find((color) => contrast(color, colors.snow) >= READ) ??
    readable(own[0] ?? ICE.ink, colors.snow, BLACK, READ)
  );
}
