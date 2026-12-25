import list from "../leagues.json";

// The league games that may be saved. Reviewed like code: each division is one whose rules admit adults only,
// with the latest birthday it takes. The program on the Mac reads the same file before it asks LiveBarn anything.

export const ROLES = ["training", "test"] as const;
export type Role = (typeof ROLES)[number];

export type Side = { id: number; name: string; division: number };
export type Game = {
  calendar: string;
  game: number;
  type: string;
  sheet: number;
  /** Local rink time, as the calendar gives it. */
  start: string;
  end: string;
  home: Side;
  away: Side;
  role: Role;
};

const divisions = new Set(list.divisions.map(({ id }) => id));
const sheets = new Set(list.sheets.map(({ id }) => id));

export const SAVES_FROM = Date.parse(`${list.savesFrom}T08:00:00Z`);

export function adultLeagueGame(game: Game): boolean {
  return (
    game.calendar === list.calendar &&
    game.type === list.type &&
    sheets.has(game.sheet) &&
    divisions.has(game.home.division) &&
    divisions.has(game.away.division)
  );
}

/** The seasons its divisions belong to: one, unless two divisions meet. */
export const seasonOf = ({ home, away }: Game) =>
  [
    ...new Set(
      list.divisions
        .filter(({ id }) => id === home.division || id === away.division)
        .map(({ season }) => season),
    ),
  ].join(",");
