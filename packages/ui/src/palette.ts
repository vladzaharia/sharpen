import type { CSSProperties } from "react";

export function isColor(value: unknown): value is string {
  return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);
}

export const TEAL = "#169b88";

const rgb = (color: string) =>
  [1, 3, 5].map((at) => Number.parseInt(color.slice(at, at + 2), 16));

function hex(channels: number[]) {
  return `#${channels.map((n) => Math.round(n).toString(16).padStart(2, "0")).join("")}`;
}

function luminance(color: string) {
  return rgb(color).reduce((sum, channel, index) => {
    const n = channel / 255;
    const linear = n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
    return sum + linear * ([0.2126, 0.7152, 0.0722][index] ?? 0);
  }, 0);
}

export function contrast(a: string, b: string) {
  const first = luminance(a);
  const second = luminance(b);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

/** Black or white guarantees at least 4.5:1, including at middle greys. */
export function contrastingInk(fill: string) {
  return contrast(fill, "#000000") >= contrast(fill, "#ffffff")
    ? "#000"
    : "#fff";
}

const base = "#393f43"; // The lightest dark surface a small accent label can sit on.
export const mix = (color: string, other: string, amount: number) => {
  const target = rgb(other);
  return hex(
    rgb(color).map((n, index) => n + ((target[index] ?? 0) - n) * amount),
  );
};

/** The smallest step towards `end` that reaches the contrast on this surface.
 * Tests the rounded color that will be painted. */
export function readable(
  color: string,
  surface: string,
  end: string,
  minimum: number,
) {
  if (contrast(color, surface) >= minimum) return color;
  let from = 0;
  let to = 1;
  for (let step = 0; step < 9; step++) {
    const at = (from + to) / 2;
    if (contrast(mix(color, end, at), surface) >= minimum) to = at;
    else from = at;
  }
  return mix(color, end, to);
}

/** Lift all channels proportionally before tinting towards white. Keep the
 * team's hue, without turning a nearly black neutral into a vivid color. */
function lift(color: string, minimum: number) {
  if (contrast(color, base) >= minimum) return color;
  const source = rgb(color);
  const scale = 255 / Math.max(32, ...source);
  const peak = hex(source.map((n) => n * scale));
  const [low, high] =
    contrast(peak, base) >= minimum ? [color, peak] : [peak, "#ffffff"];
  let from = 0;
  let to = 1;
  for (let step = 0; step < 9; step++) {
    const at = (from + to) / 2;
    if (contrast(mix(low, high, at), base) >= minimum) to = at;
    else from = at;
  }
  return mix(low, high, to);
}

/** The fill is never lightened to solve contrast elsewhere. Edges and
 * text are independent, as are the neutral and semantic foregrounds. */
export function palette(primary: string) {
  if (!isColor(primary)) throw new TypeError("Use a six-digit hex color.");
  const ink = contrastingInk(primary);
  const deep = contrast(primary, base) < 3;
  const accent = primary.toLowerCase() === TEAL ? "#7fd3c2" : lift(primary, 5);
  const toward = ink === "#fff" ? "#000000" : "#ffffff";
  const hover = mix(primary, toward, 0.18);
  const other = mix(primary, ink === "#fff" ? "#ffffff" : "#000000", 0.12);
  const hoverColor =
    contrast(primary, hover) < 1.09 && contrastingInk(other) === ink
      ? other
      : hover;
  const tokens = {
    "--primary": primary,
    "--primary-ink": ink,
    "--primary-edge": deep ? lift(primary, 3.65) : primary,
    "--primary-hover": hoverColor,
    "--accent": accent,
    "--selected": mix("#181b1e", accent, 0.11),
    "--selected-hover": mix("#181b1e", accent, 0.16),
  };
  // React's CSSProperties does not declare CSS custom properties.
  return tokens as typeof tokens & CSSProperties;
}
