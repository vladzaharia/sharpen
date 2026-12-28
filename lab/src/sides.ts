import rules from "../../video/teach/rules.json";
import list from "../leagues.json";
import { PARTS, type Sides, sidesOf } from "./rules";

// The sides of the league games the app saves. They follow from the calendar's word and the game's number alone.
// A film with a side may also be used for scouting.

/** The most that one reading takes of a film: its pieces, and their bytes together. */
export const MOST_PIECES = 8;
export const MOST_BYTES = 8_000_000_000;

/** A session never teaches, and some games are never used. `day` is when it was played. */
export const savedSides = (
  type: string,
  game: string,
  day: string,
): Sides | null => (type === list.type ? sidesOf(game, day) : null);

/**
 * For a game saved before the app's films had sides. We may have looked at it, so one whose number makes it an exam
 * gets none at all. A listed exam game keeps its side.
 */
export function lateSides(
  type: string,
  game: string,
  day: string,
): Sides | null {
  const sides = savedSides(type, game, day);
  const examines = sides && PARTS.some((part) => sides[part] === "exam");
  return examines && !rules.exam.includes(game) ? null : sides;
}
