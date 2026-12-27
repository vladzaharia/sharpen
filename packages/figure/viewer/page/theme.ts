// The colors of the page around a picture: the paper, the pen and the ground of
// the style that is shown, so that a white drawing does not sit in a black frame.
import { Color } from "three";
import { STYLES, type StyleName } from "../../src";
import type { Style } from "../../src/styles";

const NIGHT = { paper: "#11171c", ink: "#e8eef2", back: "#0b0f13" };
export function theme(style: StyleName) {
  const { drawing }: Style = STYLES[style];
  const { paper, ink, back } = drawing ?? NIGHT;
  const { r, g, b } = new Color(paper);
  const light = 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.4;
  /** One color for what is chosen, as deep as its paper needs. */
  return { paper, ink, back, light, accent: light ? "#0fb5a0" : "#12e8ca" };
}
export type Theme = ReturnType<typeof theme>;

export function paint(node: HTMLElement, { paper, ink, back, light, accent }: Theme) {
  for (const [name, value] of Object.entries({ paper, ink, back, accent })) node.style.setProperty(`--${name}`, value);
  node.style.colorScheme = light ? "light" : "dark";
  node.dataset.paper = light ? "light" : "dark";
}
