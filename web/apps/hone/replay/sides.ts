import { createContext } from "react";
import type { FilmSide } from "../../../../src/team/coaching/film-sides";

export type { FilmSide };

/** The answer kept for each film, and how to keep a new one. */
export const FilmSides = createContext<{
  sides?: Record<string, FilmSide>;
  save?: (game: string, side: FilmSide) => void;
}>({});

/** What each third of the drawn rink is called, left to right. Whose end is
 * whose changes by period, so a third is never named after a team. */
export function endNames(): [string, string, string] {
  return ["End", "Middle", "Far end"];
}
