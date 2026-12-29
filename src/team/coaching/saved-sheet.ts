// Types alone: what the server and the learning store say to each other about the numbers of a league game.

/** A league game as both sides know it. */
export type SavedGame = {
  /** Local time at the rink, to the minute: "2026-12-10T20:00". */
  start: string;
  home: string;
  away: string;
};
type Dressed = { skaters: number[]; goalies: number[] };
/** The sweater numbers of both teams' season, without a name: who may have played. */
export type SavedSheet = { home: Dressed; away: Dressed };
/** How many films lack their numbers, and the games among those asked about, by place, that are one of them. */
export type Wanted = { films: number; games: number[] };
/** The sheet of the game at this place of the list. */
export type Handed = { game: number; sheet: SavedSheet };
