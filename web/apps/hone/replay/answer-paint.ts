import type { SweaterColors } from "../../../../packages/ui/src/ice";
import { type Paint, paintProps } from "../../../../packages/ui/src/paint";
import { plusPaint } from "../film/plus";

export type AnswerSide = "film" | "do";
export type Clubs = { ours: SweaterColors; theirs: SweaterColors };

/** Lightness and the two axes of color, as an eye tells them apart. */
function seen(hex: string) {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((at) => {
    const value = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ] as const;
}

/** Two clubs in nearly the same color: the block would not seem to change. */
export function alike(one: string, two: string) {
  const [a, b] = [seen(one), seen(two)];
  return Math.hypot(a[0] - b[0], (a[1] - b[1]) * 2, (a[2] - b[2]) * 2) < 0.24;
}

/** For the element that is the whole block. Its paint says whose side it is:
 * the film is theirs, what to do is ours. */
export function answerPaint(side: AnswerSide, clubs?: Clubs) {
  if (!clubs) return paintProps(plusPaint, side === "film");
  const { ours, theirs } = clubs;
  const team = (club: SweaterColors): Exclude<Paint, string> => ({
    team: club.primary,
    second: club.secondary,
  });
  return paintProps(
    side === "film"
      ? team(theirs)
      : { ...team(ours), deep: alike(ours.primary, theirs.primary) },
  );
}
