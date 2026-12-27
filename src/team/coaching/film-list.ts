// The film the list wants, as the rink's public calendar has it.
// A day that cannot be read is unknown, never a day with nothing wanted.

import { Temporal } from "@js-temporal/polyfill";
import list from "../../../lab/leagues.json";
import { notOnTheList, WANTED_FROM } from "../../../lab/src/allowed";
import {
  API,
  type Ask,
  type Film,
  MAX_BYTES,
  MOST,
  number,
  type Refused,
  readDay,
  record,
  text,
  time,
  whole,
} from "../../../lab/src/calendar";
import { fetchSource } from "../../stick-puck/fetch";

export type { Ask, Film, Refused };

/** Days one question may span: the night's look goes 28 back. */
const MOST_DAYS = 62;

const askCalendar: Ask = async (url) => {
  const answer = await fetchSource({
    method: "GET",
    url,
    headers: { Accept: "application/vnd.api+json" },
    maxBytes: MAX_BYTES,
  });
  return answer.ok ? answer.body : null;
};

export type Wanted = {
  films: Film[];
  /** Events about the list that are not saved, for the operator's line. */
  refused: Refused[];
  /** Days the calendar gave no usable answer for. */
  unknown: string[];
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
    const found = await readDay(day, ask, since);
    if (!found) {
      wanted.unknown.push(day.toString());
      continue;
    }
    wanted.films.push(...found.films);
    wanted.refused.push(...found.refused);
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
