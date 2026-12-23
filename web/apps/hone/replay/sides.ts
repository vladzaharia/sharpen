import { createContext } from "react";
import type { FilmSide } from "../../../../src/team/coaching/film-sides";

export type { FilmSide };

/** The answer kept for each film, and how to keep a new one. */
export const FilmSides = createContext<{
  sides?: Record<string, FilmSide>;
  save?: (game: string, side: FilmSide) => void;
}>({});

/** What each third of the drawn rink is called, left to right. */
export function endNames(side?: FilmSide): [string, string, string] {
  if (side === "left") return ["Our end", "Middle", "Their end"];
  if (side === "right") return ["Their end", "Middle", "Our end"];
  return ["End", "Middle", "Far end"];
}
