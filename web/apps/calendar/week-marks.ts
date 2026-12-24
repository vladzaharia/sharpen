import { Temporal } from "@js-temporal/polyfill";
import { deviceKey } from "../../../src/mobile/model";
import { FIRST, hourOf } from "./ice-board";
import type { CalendarItem } from "./model";
import type { BoardDay, Mark } from "./week-board";

/** A thing that does not say when it ends takes an hour. */
const HOUR = 3600;

/** The seven days that the board shows from its first one. */
export const boardDays = (first: string) =>
  Array.from({ length: 7 }, (_, days) =>
    Temporal.PlainDate.from(first).add({ days }).toString(),
  );

/** The day that the board starts on for a trip: where it stands, when it shows all of the trip. */
export function tripBoard(
  first: string,
  month: boolean,
  trip: { start: number; end: number },
  zone: string,
) {
  const dayOf = (ms: number) =>
    Temporal.Instant.fromEpochMilliseconds(ms)
      .toZonedDateTimeISO(zone)
      .toPlainDate()
      .toString();
  const start = dayOf(trip.start);
  const days = boardDays(first);
  return !month && days.includes(start) && days.includes(dayOf(trip.end - 1))
    ? first
    : start;
}

/** A board asks for the same few words of every plan: one formatter for each. */
const formats = new Map<string, Intl.DateTimeFormat>();
function word(date: Date, options: Intl.DateTimeFormatOptions) {
  const key = JSON.stringify(options);
  let format = formats.get(key);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", options);
    formats.set(key, format);
  }
  return format.format(date);
}

/** "Kraken at Mighty Ducks, Fri 11, 8:30 PM" */
export function markLabel(name: string, startsAt: number, timeZone: string) {
  const at = new Date(startsAt * 1000);
  return [
    name,
    `${word(at, { weekday: "short", timeZone })} ${word(at, { day: "numeric", timeZone })}`,
    word(at, { hour: "numeric", minute: "2-digit", timeZone }),
  ].join(", ");
}

export const boardDay = (
  day: string,
  today: string,
  marks: Mark[],
): BoardDay => ({
  day,
  weekday: word(new Date(`${day}T12:00Z`), {
    weekday: "short",
    timeZone: "UTC",
  }),
  date: Number(day.slice(8)),
  today: day === today,
  marks,
});

/** The id that the phone's plan of a row has: two rows may start together. */
export function planId({
  key,
  kind,
  rinkId,
}: Pick<CalendarItem, "key" | "kind" | "rinkId">) {
  const own = key.slice(key.indexOf("-") + 1);
  if (kind === "event") return `event-${deviceKey(own)}`;
  if (kind === "drop-in" || kind === "stick-puck")
    return `ice-${deviceKey(rinkId, own)}`;
  // The pairs of a session are one drop-off.
  if (kind === "sharpening")
    return `cut-${deviceKey(own.slice(0, own.lastIndexOf("-")))}`;
  return key;
}

/** A plan as a plate, between the way there and back where the phone knows them. */
export function planMark(
  item: CalendarItem,
  day: string,
  timeZone: string,
  trip?: { leave?: number; back?: number },
): Mark {
  // Where the plan is, as its row says it.
  const zone = item.timeZone ?? timeZone;
  const hour = (seconds: number) => hourOf(day, seconds * 1000, zone);
  // What began the night before and is still on stands from the row's start.
  const began = hour(item.startsAt);
  const start = began < 0 ? FIRST : began;
  const end = Math.max(start + 0.25, hour(item.endsAt ?? item.startsAt + HOUR));
  return {
    key: item.key,
    label: markLabel(item.look.name, item.startsAt, zone),
    sign: item.look.sign,
    from: Math.min(start, trip?.leave ? hour(trip.leave / 1000) : start),
    to: Math.max(end, trip?.back ? hour(trip.back / 1000) : end),
    plate: { paint: item.look.paint, start, end },
  };
}
