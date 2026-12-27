// The film the list wants, as the rink's public calendar has it. An answer is checked before it is used.
// A day that cannot be read is unknown, never a day with nothing wanted.

import { Temporal } from "@js-temporal/polyfill";
import list from "../../../lab/leagues.json";
import {
  type CalendarFilm,
  instantOf,
  type Judged,
  type Kept,
  notOnTheList,
  WANTED_FROM,
  wantedFilm,
} from "../../../lab/src/allowed";
import { fetchSource } from "../../stick-puck/fetch";

const API = "https://api.daysmartrecreation.com/v1";
const MAX_BYTES = 3_000_000;
/** Events in one answer. All rinks together have under 150 in a day. */
const MOST = 500;
/** Days one question may span: the night's look goes 28 back. */
const MOST_DAYS = 62;

/** The body of one public address, or null when it was refused, too large or late. */
export type Ask = (url: string) => Promise<string | null>;

const askCalendar: Ask = async (url) => {
  const answer = await fetchSource({
    method: "GET",
    url,
    headers: { Accept: "application/vnd.api+json" },
    maxBytes: MAX_BYTES,
  });
  return answer.ok ? answer.body : null;
};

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

export type Wanted = {
  films: Film[];
  /** Events about the list that are not saved, for the operator's line. */
  refused: Refused[];
  /** Days the calendar gave no usable answer for. */
  unknown: string[];
};

type Event = Omit<CalendarFilm, "calendar" | "end" | "teams" | "sheet"> & {
  sheet: number | null;
  end: string | null;
  teams: number[];
};

const record = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("not an object");
  return value as Record<string, unknown>;
};

const rows = (value: unknown): unknown[] => {
  if (!Array.isArray(value)) throw new Error("not a list");
  return value;
};

const number = (value: unknown): number => {
  if (
    (typeof value !== "number" && typeof value !== "string") ||
    !/^[1-9]\d{0,8}$/.test(String(value))
  )
    throw new Error("not a number");
  return Number(value);
};

const numberOrNone = (value: unknown) =>
  value === null || value === undefined ? null : number(value);

const time = (value: unknown): string => {
  if (
    typeof value !== "string" ||
    !/^20\d\d-\d\d-\d\dT\d\d:\d\d:\d\d$/.test(value)
  )
    throw new Error("not a time");
  Temporal.PlainDateTime.from(value, { overflow: "reject" });
  return value;
};

const text = (value: unknown, most: number): string => {
  if (typeof value !== "string" || !value || value.length > most)
    throw new Error("not text");
  return value;
};

/** A whole answer of one page. */
const whole = (body: string) => {
  const answer = record(JSON.parse(body));
  const data = rows(answer.data);
  if (record(record(answer.meta).page).total !== data.length)
    throw new Error("not the whole answer");
  return { data, included: answer.included };
};

function readEvents(body: string) {
  const { data, included } = whole(body);
  const leagues = new Map<number, number | null>();
  for (const item of rows(included ?? [])) {
    const entry = record(item);
    if (entry.type === "teams")
      leagues.set(
        number(entry.id),
        numberOrNone(record(entry.attributes).league_id),
      );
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
  return { events, leagues };
}

/** The films of one day, from an answer that also holds the evening before and the night after. */
function filmsOf(day: string, body: string, since: string) {
  const { events, leagues } = readEvents(body);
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
  return { films, refused };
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

/**
 * The films the list wants that start from `from` to `to` (local days, both in), ended or not.
 * One request for each day. Days before the list's first day are not asked for.
 */
export async function wantedFilms(
  from: string,
  to: string,
  { ask = askCalendar, since = WANTED_FROM } = {},
): Promise<Wanted> {
  const last = Temporal.PlainDate.from(to);
  let day = Temporal.PlainDate.from(from < since ? since : from);
  if (day.until(last).days >= MOST_DAYS) throw new RangeError("too many days");
  const wanted: Wanted = { films: [], refused: [], unknown: [] };
  for (
    ;
    Temporal.PlainDate.compare(day, last) <= 0;
    day = day.add({ days: 1 })
  ) {
    try {
      const body = await ask(dayUrl(day));
      if (body === null) throw new Error("no answer");
      const found = filmsOf(day.toString(), body, since);
      wanted.films.push(...found.films);
      wanted.refused.push(...found.refused);
    } catch {
      wanted.unknown.push(day.toString());
    }
  }
  return wanted;
}

export type League = { id: number; name: string; start: string };

/**
 * Leagues that look like ours, began or begin within 21 days of `today`, and are not in the file.
 * Null when the calendar gave no usable answer.
 */
export async function unlistedLeagues(
  today: string,
  ask: Ask = askCalendar,
): Promise<League[] | null> {
  const day = Temporal.PlainDate.from(today);
  const params = new URLSearchParams({
    company: list.calendar,
    "filter[start_date__gte]": `${day.subtract({ days: 21 })}T00:00:00`,
    "filter[start_date__lte]": `${day.add({ days: 21 })}T23:59:59`,
    "page[size]": String(MOST),
  });
  try {
    const body = await ask(`${API}/leagues?${params}`);
    if (body === null) return null;
    return whole(body)
      .data.map((item) => {
        const entry = record(item);
        const facts = record(entry.attributes);
        return {
          id: number(entry.id),
          name: text(facts.name, 200),
          start: time(facts.start_date).slice(0, 10),
        };
      })
      .filter(({ id, name }) => notOnTheList(id, name));
  } catch {
    return null;
  }
}
