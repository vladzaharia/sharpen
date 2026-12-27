import { Temporal } from "@js-temporal/polyfill";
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

// The list the app saves by itself (`wanted`). The app and the store ask the same questions here.
// A game is matched by its two teams: most games name no league of their own.

const wanted = list.wanted;
const ZONE = "America/Los_Angeles";

export const WANTED_FROM = wanted.from;

/** An event of the public calendar, by numbers only. Times are local rink time, "2027-01-03T22:50:00". */
export type CalendarFilm = {
  calendar: string;
  game: number;
  type: string;
  sheet: number;
  start: string;
  end: string;
  /** The event's own league: often absent, and then it says nothing. */
  league: number | null;
  /** Home first. A session has one. */
  teams: { id: number; league: number | null }[];
};

/** What is kept of a film, in local rink time. */
export type Kept = { start: string; end: string };

export type Judged =
  | { ok: true; kept: Kept; colors?: string[] }
  | { ok: false; why: "unlisted" | "time" | "sheet" | "adults" };

/** The moment of a local rink time. Throws for one that does not exist or happens twice. */
export const instantOf = (local: string): number =>
  Temporal.PlainDateTime.from(local, { overflow: "reject" }).toZonedDateTime(
    ZONE,
    { disambiguation: "reject" },
  ).epochMilliseconds;

/** Whether a league admits only people who are 18 on that day, by its youngest birthday in the file. */
const adultsOn = (bornBy: string, day: string) =>
  bornBy <= Temporal.PlainDate.from(day).subtract({ years: 18 }).toString();

const exists = (...times: string[]) => {
  try {
    return times.map(instantOf);
  } catch {
    return null;
  }
};

/** Whether this one event is on the list, and what is kept of it. `since` is the first day of the list. */
export function wantedFilm(film: CalendarFilm, since = wanted.from): Judged {
  const no = (why: "unlisted" | "time" | "sheet" | "adults"): Judged => ({
    ok: false,
    why,
  });
  const day = film.start.slice(0, 10);
  if (film.calendar !== list.calendar || day < since) return no("unlisted");
  if (film.type === list.type) {
    if (
      !film.teams.some(
        ({ id, league }) =>
          wanted.teams.includes(id) ||
          wanted.leagues.some((entry) => entry.id === league),
      )
    )
      return no("unlisted");
    const adults = [...wanted.leagues, ...wanted.otherLeagues];
    const admits = (league: number | null) =>
      adults.some(
        (entry) => entry.id === league && adultsOn(entry.bornBy, day),
      );
    const [home, away] = film.teams;
    if (
      film.teams.length !== 2 ||
      home?.id === away?.id ||
      !film.teams.every(({ league }) => admits(league)) ||
      (film.league !== null && !admits(film.league))
    )
      return no("adults");
    if (!sheets.has(film.sheet)) return no("sheet");
    const times = exists(film.start, film.end);
    const length = times ? (times[1] ?? 0) - (times[0] ?? 0) : 0;
    if (length <= 0 || length > 4 * 3_600_000) return no("time");
    return { ok: true, kept: { start: film.start, end: film.end } };
  }
  const [team] = film.teams;
  const listed = wanted.sessions.filter(
    (entry) =>
      entry.type === film.type &&
      (entry.id === film.league || entry.id === team?.league),
  );
  if (!listed.length) return no("unlisted");
  const session = listed.find((entry) => entry.team === team?.id);
  if (
    !session ||
    film.teams.length !== 1 ||
    team?.league !== session.id ||
    film.league !== session.id
  )
    return no("unlisted");
  if (!adultsOn(session.bornBy, day)) return no("adults");
  if (film.sheet !== session.sheet) return no("sheet");
  const at = (time: string | undefined) => `${day}T${time}:00`;
  const kept = { start: at(session.kept[0]), end: at(session.kept[1]) };
  if (
    film.start !== at(session.listed[0]) ||
    film.end !== at(session.listed[1]) ||
    !exists(kept.start, kept.end)
  )
    return no("time");
  return { ok: true, kept, colors: session.colors };
}

/** A half hour of a sheet, as the rink's camera is bought: its local start and its moment. */
export type HalfHour = { sheet: number; start: string; at: number };

/** The half hours that cover what is kept. The first may start before it: cut, never keep, what comes before. */
export function halfHours(sheet: number, kept: Kept): HalfHour[] {
  const step = 1_800_000;
  const end = instantOf(kept.end);
  const halves: HalfHour[] = [];
  // The zone's offsets are whole hours, so clock half hours are half hours of the epoch.
  for (
    let at = instantOf(kept.start) - (instantOf(kept.start) % step);
    at < end;
    at += step
  )
    halves.push({
      sheet,
      start: Temporal.Instant.fromEpochMilliseconds(at)
        .toZonedDateTimeISO(ZONE)
        .toPlainDateTime()
        .toString({ smallestUnit: "second" }),
      at,
    });
  return halves;
}

/** Whether a league of the calendar looks like one of ours and is not in the file. A person adds it. */
export const notOnTheList = (league: number, name: string): boolean =>
  wanted.lookFor.some((words) =>
    name.toLowerCase().startsWith(words.toLowerCase()),
  ) &&
  ![...wanted.leagues, ...wanted.otherLeagues, ...wanted.sessions].some(
    ({ id }) => id === league,
  );
