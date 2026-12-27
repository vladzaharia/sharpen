import list from "../leagues.json";

// The film that may be saved. Reviewed like code: each division and session league is one whose rules admit adults only,
// with the latest birthday it takes. The program on the Mac reads the same file before it asks LiveBarn anything.
// Film for scouting is named one by one in `scouting`, with the moments it starts and ends. Nothing else is saved for it.

// What a game was asked for. A film is used for that and nothing else.
export const PURPOSES = ["training", "test", "scouting"] as const;
export type Purpose = (typeof PURPOSES)[number];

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
  purpose: Purpose;
};

const divisions = new Set(list.divisions.map(({ id }) => id));
const sessions = new Set(list.sessions.map(({ id }) => id));
const sheets = new Set(list.sheets.map(({ id }) => id));
const scouting = new Map(list.scouting.map((film) => [film.game, film]));

export const SAVES_FROM = Date.parse(`${list.savesFrom}T08:00:00Z`);

const sameSide = (one: Side, other: Side) =>
  one.id === other.id &&
  one.name === other.name &&
  one.division === other.division;

export function mayBeSaved(game: Game): boolean {
  const { type, home, away } = game;
  const leagues = type === list.type ? divisions : sessions;
  if (
    game.calendar !== list.calendar ||
    !sheets.has(game.sheet) ||
    !leagues.has(home.division) ||
    !leagues.has(away.division)
  )
    return false;
  // A session is saved for scouting only.
  if (game.purpose !== "scouting") return type === list.type;
  const film = scouting.get(game.game);
  return (
    film !== undefined &&
    film.type === type &&
    film.sheet === game.sheet &&
    film.start === game.start &&
    film.end === game.end &&
    sameSide(film.home, home) &&
    sameSide(film.away, away)
  );
}

/** Whether a film already in the store is on the list for scouting. */
export const isListed = (film: string) =>
  list.scouting.some(({ game }) => film === `${list.calendar}-${game}`);

/** The seasons its divisions belong to: one, unless two divisions meet. */
export const seasonOf = ({ home, away }: Game) =>
  [
    ...new Set(
      [...list.divisions, ...list.sessions]
        .filter(({ id }) => id === home.division || id === away.division)
        .map(({ season }) => season),
    ),
  ].join(",");
