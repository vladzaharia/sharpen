import { sha256Hex } from "../../src/sha256";
import rules from "../../video/teach/rules.json";

// What a saved league game is for, by its number alone. The teaching program reads the same file.

export const PARTS = ["numbers", "puck"] as const;
export type Part = (typeof PARTS)[number];
export type Side = "teach" | "choose" | "exam";
export type Sides = Record<Part, Side>;

function sideOf(part: Part, game: string): Side {
  const byHand: Partial<Record<string, string>> = rules.byHand[part];
  const named = byHand[game];
  if (named) return named as Side;
  if (rules.exam.includes(game)) return "exam";
  if (rules.teach.includes(game)) return "teach";
  const digest = sha256Hex(new TextEncoder().encode(`hone-side-1:${game}`));
  const n = Number.parseInt(digest.slice(0, 8), 16) % 10;
  return n < 2 ? "exam" : n === 2 ? "choose" : "teach";
}

/** The game's side in each part, for all time, or null for one that is never used. `day` is when it was played. */
export function sidesOf(game: string, day: string): Sides | null {
  if (rules.never.includes(game) || rules.neverDays.includes(day)) return null;
  return { numbers: sideOf("numbers", game), puck: sideOf("puck", game) };
}

/** An exam in one part is enough: nothing learns from such a film but by its side. */
export const purposeOf = (sides: Sides): "training" | "test" =>
  PARTS.some((part) => sides[part] === "exam") ? "test" : "training";
