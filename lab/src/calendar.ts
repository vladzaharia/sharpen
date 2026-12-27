// Reads the rink's public calendar and judges what it says against the list. The app and the store both use it.
// An answer is checked before it is used. The caller brings the way to ask.

import { Temporal } from "@js-temporal/polyfill";
import list from "../leagues.json";
import {
  type CalendarFilm,
  instantOf,
  type Judged,
  type Kept,
  wantedFilm,
} from "./allowed";

export const API = "https://api.daysmartrecreation.com/v1";
export const MAX_BYTES = 3_000_000;
/** Events in one answer. All rinks together have under 150 in a day. */
export const MOST = 500;

/** The body of one public address, or null when it was refused, too large or late. */
export type Ask = (url: string) => Promise<string | null>;

export type Film = CalendarFilm & {
  kept: Kept;
  colors?: string[];
  /** The moment the kept time ends: nothing is bought before. */
  endsAt: number;
};

export type Refused = {
  game: number;
  start: string;
  why: Exclude<Judged, { ok: true }>["why"] | "shared";
};

type Event = Omit<CalendarFilm, "calendar" | "end" | "teams" | "sheet"> & {
  sheet: number | null;
  end: string | null;
  teams: number[];
};

export const record = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("not an object");
  return value as Record<string, unknown>;
};

export const rows = (value: unknown): unknown[] => {
  if (!Array.isArray(value)) throw new Error("not a list");
  return value;
};

export const number = (value: unknown): number => {
  if (
    (typeof value !== "number" && typeof value !== "string") ||
    !/^[1-9]\d{0,8}$/.test(String(value))
  )
    throw new Error("not a number");
  return Number(value);
};

const numberOrNone = (value: unknown) =>
  value === null || value === undefined ? null : number(value);

export const time = (value: unknown): string => {
  if (
    typeof value !== "string" ||
    !/^20\d\d-\d\d-\d\dT\d\d:\d\d:\d\d$/.test(value)
  )
    throw new Error("not a time");
  Temporal.PlainDateTime.from(value, { overflow: "reject" });
  return value;
};

export const text = (value: unknown, most: number): string => {
  if (typeof value !== "string" || !value || value.length > most)
    throw new Error("not text");
  return value;
};

/** A whole answer of one page. */
export const whole = (body: string) => {
  const answer = record(JSON.parse(body));
  const data = rows(answer.data);
  if (record(record(answer.meta).page).total !== data.length)
    throw new Error("not the whole answer");
  return { data, included: answer.included };
};

function readEvents(body: string) {
  const { data, included } = whole(body);
  const leagues = new Map<number, number | null>();
  const names = new Map<number, string>();
  for (const item of rows(included ?? [])) {
    const entry = record(item);
    if (entry.type !== "teams") continue;
    const facts = record(entry.attributes);
    leagues.set(number(entry.id), numberOrNone(facts.league_id));
    // Only the store wants names: a team without one does not spoil the day.
    if (typeof facts.name === "string" && facts.name)
      names.set(number(entry.id), facts.name);
  }
  const events = data.map((item): Event => {
    const entry = record(item);
    const facts = record(entry.attributes);
    return {
      game: number(entry.id),
      type: text(facts.event_type_id, 8),
      sheet: numberOrNone(facts.resource_id),
      start: time(facts.start),
      end: facts.end === null ? null : time(facts.end),
      league: numberOrNone(facts.league_id),
      teams: [facts.hteam_id, facts.vteam_id]
        .filter((team) => team !== null && team !== undefined)
        .map(number),
    };
  });
  return { events, leagues, names };
}

/** The films of one day, from an answer that also holds the evening before and the night after. */
function filmsOf(day: string, body: string, since: string) {
  const { events, leagues, names } = readEvents(body);
  const judged: { film: Film; own: boolean }[] = [];
  const refused: Refused[] = [];
  for (const event of events) {
    if (!event.start.startsWith(day)) continue;
    const film: CalendarFilm = {
      ...event,
      calendar: list.calendar,
      sheet: event.sheet ?? 0,
      end: event.end ?? event.start,
      teams: event.teams.map((id) => ({ id, league: leagues.get(id) ?? null })),
    };
    const verdict = wantedFilm(film, since);
    if (verdict.ok)
      judged.push({
        film: {
          ...film,
          kept: verdict.kept,
          ...(verdict.colors && { colors: verdict.colors }),
          endsAt: instantOf(verdict.kept.end),
        },
        own: film.type !== list.type,
      });
    else if (verdict.why !== "unlisted")
      refused.push({ game: film.game, start: film.start, why: verdict.why });
  }
  // Nothing else may stand on the sheet, or the film would hold other people. Listed sessions may meet each other.
  const sessions = new Set(
    judged.filter(({ own }) => own).map(({ film }) => film.game),
  );
  const films: Film[] = [];
  for (const { film, own } of judged) {
    // Local times of one shape sort as text.
    const [from = ""] = [film.start, film.kept.start].sort();
    const [, to = ""] = [film.end, film.kept.end].sort();
    const shared = events.some(
      (other) =>
        other.game !== film.game &&
        !(own && sessions.has(other.game)) &&
        other.sheet === film.sheet &&
        other.start < to &&
        !(other.end && other.end <= from),
    );
    if (shared)
      refused.push({ game: film.game, start: film.start, why: "shared" });
    else films.push(film);
  }
  return { films, refused, names };
}

const dayUrl = (day: Temporal.PlainDate) => {
  const params = new URLSearchParams({
    company: list.calendar,
    "filter[start__gte]": `${day.subtract({ days: 1 })}T12:00:00`,
    "filter[start__lte]": `${day.add({ days: 1 })}T05:59:59`,
    include: "homeTeam,visitingTeam",
    "page[size]": String(MOST),
  });
  return `${API}/events?${params}`;
};

/** One local day in one request: its films, what is refused and the teams' names. Null without a usable answer. */
export async function readDay(
  day: Temporal.PlainDate,
  ask: Ask,
  since: string,
) {
  try {
    const body = await ask(dayUrl(day));
    return body === null ? null : filmsOf(day.toString(), body, since);
  } catch {
    return null;
  }
}
