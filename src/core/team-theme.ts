import { formatColor, parseColor } from "../../packages/ui/src/color-value.ts";
import { contrast, palette } from "../../packages/ui/src/palette.ts";
import type { JerseyColors } from "./jerseys.ts";

export type Scheme = "light" | "dark";

export function mix(a: string, b: string, weight: number) {
  const byte = (s: string, i: number) => Number.parseInt(s.slice(i, i + 2), 16);
  return (
    "#" +
    [1, 3, 5]
      .map((i) =>
        Math.round(byte(a, i) * (1 - weight) + byte(b, i) * weight)
          .toString(16)
          .padStart(2, "0"),
      )
      .join("")
  );
}

/** Find the smallest change that works on every surface. Test the actual
 * rounded sRGB value that will be painted, including at middle greys. */
export function readable(
  color: string,
  surface: string,
  ink: string,
  ratio: number,
) {
  if (contrast(color, surface) >= ratio) return color;
  let low = 0,
    high = 1;
  for (let i = 0; i < 9; i++) {
    const weight = (low + high) / 2;
    if (contrast(mix(color, ink, weight), surface) >= ratio) high = weight;
    else low = weight;
  }
  return mix(color, ink, high);
}

/** Consider both jerseys as a set. A vivid detail can outrank a large white
 * or black panel. Prefer a complementary hue for the surface tint and let
 * all four samples influence the neutrals. The original kits never change. */
export function teamTheme(
  colors: JerseyColors,
  scheme: Scheme,
  fixedAccent?: string,
) {
  const light = scheme === "light";
  const paper = light ? "#ffffff" : "#000000";
  const ink = light ? "#000000" : "#ffffff";
  const samples = [
    colors.home.primary,
    colors.home.secondary,
    colors.away.primary,
    colors.away.secondary,
  ]
    .sort()
    .map((hex) => {
      const hsv = parseColor(hex);
      const chroma = (hsv.saturation / 100) * Math.sqrt(hsv.brightness / 100);
      return {
        hex,
        hsv,
        chroma,
        score: chroma + 0.22 * Math.log(contrast(hex, paper)),
      };
    });
  const winner = samples.reduce((a, b) => (a.score >= b.score ? a : b));
  const weight = (s: typeof winner) => {
    const distance = ((s.hsv.hue - winner.hsv.hue) * Math.PI) / 180;
    const harmony = 1 - Math.cos(distance);
    return (
      1 + s.chroma * (1 + 2 * harmony) + Math.log(contrast(s.hex, ink)) * 0.55
    );
  };
  let total = 0,
    tint = paper;
  for (const sample of samples) {
    const w = weight(sample);
    total += w;
    tint = mix(tint, sample.hex, w / total);
  }
  // Keep hue in near-black colors without amplifying noise in a neutral.
  // A pair of complementary jerseys can average out to grey. Keep a
  // recognizable undertone even when the palette includes white fabric.
  const accentTeam = !fixedAccent && winner.chroma > 0.1;
  if (accentTeam) {
    const other = samples.reduce((a, b) => (weight(a) >= weight(b) ? a : b));
    tint = mix(tint, other.chroma > 0.28 ? other.hex : winner.hex, 0.54);
  }
  const hue = parseColor(tint);
  const tone = (brightness: number, saturation: number) =>
    formatColor({
      ...hue,
      brightness,
      saturation:
        saturation *
        Math.min(1, hue.saturation / 58) *
        Math.min(1, hue.brightness / 12),
    });
  const ground = light ? tone(97, 8) : accentTeam ? tone(14, 76) : tone(9, 52);
  const surface = light
    ? tone(100, 2)
    : accentTeam
      ? tone(19, 68)
      : tone(14, 45);
  const raised = light ? tone(98, 4) : accentTeam ? tone(22, 59) : tone(18, 40);
  const steel = light ? tone(94, 8) : accentTeam ? tone(25, 55) : tone(22, 34);
  const active = light
    ? tone(91, 10)
    : accentTeam
      ? tone(29, 47)
      : tone(26, 30);
  const vivid = light
    ? winner.hex
    : formatColor({
        ...winner.hsv,
        brightness: Math.max(
          winner.hsv.brightness,
          Math.min(94, winner.hsv.brightness * 3),
        ),
      });
  const primary = readable(fixedAccent ?? vivid, active, ink, 3.1);
  const selected = mix(surface, primary, light ? 0.09 : 0.13);
  const hover = mix(surface, primary, light ? 0.15 : 0.18);
  const limit = [active, hover].reduce((a, b) =>
    contrast(a, ink) < contrast(b, ink) ? a : b,
  );
  const text = (color: string) => readable(color, limit, ink, 4.65);
  const darkInk = light ? "#152029" : "#f4f8fb";
  const danger = text(light ? "#b12530" : "#ff9186");
  return {
    ...palette(primary),
    "--primary-edge": readable(primary, limit, ink, 3.1),
    "--accent": text(primary),
    "--selected": selected,
    "--selected-hover": hover,
    "--ground": ground,
    "--surface": surface,
    "--raised": raised,
    "--steel": steel,
    "--segment-active": active,
    "--snow": text(mix(darkInk, tint, 0.04)),
    "--frost": text(mix(darkInk, tint, 0.09)),
    "--muted": text(mix(darkInk, surface, 0.32)),
    "--rule": mix(surface, ink, light ? 0.17 : 0.15),
    "--line-strong": readable(mix(surface, ink, 0.4), limit, ink, 3.1),
    "--ice-line": mix(surface, ink, 0.35),
    "--completed": text(light ? "#00734a" : "#76dfad"),
    "--warning": text(light ? "#8c5200" : "#ffbd60"),
    "--danger": danger,
    "--danger-fill-hover": mix(danger, ink, 0.17),
    "--tone-success": light ? "#d9f4e6" : "#173329",
    "--tone-warning": light ? "#fff0d2" : "#3b3022",
    "--tone-error": light ? "#ffe5e1" : "#402422",
  };
}
