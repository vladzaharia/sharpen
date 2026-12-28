import { Temporal } from "@js-temporal/polyfill";
import {
  clock,
  gameDateTime,
  monthAndYear,
  weekdayOf,
  awayZone as zoneAway,
  zoneExact,
  zoneShort,
} from "../../../src/core/game-clock";
import type { CalendarRange } from "./model";
import { calendarSelection } from "./search";

export const calendarDay = (seconds: number, timeZone: string) =>
  gameDateTime(seconds, timeZone).toPlainDate().toString();

export const dayButtonLabel = (date: Temporal.PlainDate) =>
  `${weekdayOf(date)} ${date.day} ${monthAndYear(date)}`;

export function calendarGrid(day: string, month: boolean) {
  const date = Temporal.PlainDate.from(day);
  const first = month ? date.with({ day: 1 }) : date;
  const offset = first.dayOfWeek % 7;
  const from = first.subtract({ days: offset });
  const weeks = month ? Math.ceil((offset + first.daysInMonth) / 7) : 1;
  return { from, weeks };
}

/** Include the month edges, the whole rolling agenda even at month-end,
 * and a preceding night so public skates can finish after midnight. */
export function calendarRange(
  search: Record<string, unknown>,
  today: string,
): CalendarRange {
  const valid = calendarSelection(search);
  const day = valid.day ?? today;
  const view = valid.view === "month" ? "month" : "agenda";
  const { from, weeks } = calendarGrid(day, true);
  const end = from.add({ weeks }).subtract({ days: 1 });
  const through = Temporal.PlainDate.from(day).add({ days: 6 });
  return {
    from: from.subtract({ days: 1 }).toString(),
    to: (Temporal.PlainDate.compare(end, through) > 0
      ? end
      : through
    ).toString(),
    day,
    view,
    today,
  };
}

export function calendarWindow({ day, view }: CalendarRange) {
  const end = Temporal.PlainDate.from(day).add({
    days: view === "month" ? 0 : 6,
  });
  return { from: day, to: end.toString() };
}

export type CalendarTimeProps = {
  startsAt: number;
  endsAt?: number | null;
  timeZone: string;
  deviceZone?: string;
};

/** The zone of a time, only when the reader's own clock says another. */
export const awayZone = (
  seconds: number,
  timeZone: string,
  reader = Temporal.Now.timeZoneId(),
) => zoneAway(seconds, timeZone, reader);

/** The zone to write a time in, so that it is the reader's own. */
export const readerZone = (seconds: number, timeZone: string) =>
  awayZone(seconds, timeZone) ? Temporal.Now.timeZoneId() : timeZone;

/** "Until 8:30 PM", with the weekday when it ends on another day, and the zone
 * when it is not the reader's. */
export function untilWords(
  startsAt: number,
  endsAt: number,
  timeZone: string,
  reader?: string,
) {
  const away = awayZone(endsAt, timeZone, reader);
  return `Until ${clockFrom(startsAt, endsAt, timeZone)}${away ? ` ${away}` : ""}`;
}

/** A plan from its start to its end, the start apart so it can stand large:
 * "6:30" and "to 7:30 PM", with the zone when it is not the reader's. */
export function startAndEnd(
  startsAt: number,
  endsAt: number,
  timeZone: string,
  reader?: string,
) {
  const away = awayZone(endsAt, timeZone, reader);
  const [start = "", half] = clock(startsAt, timeZone).split(/\s+/u);
  const ends = `to ${clockFrom(startsAt, endsAt, timeZone)}${away ? ` ${away}` : ""}`;
  return {
    start,
    rest: half && !ends.includes(half) ? `${half} ${ends}` : ends,
  };
}

/** A time of a plan that starts at `startsAt`, with the weekday when it falls on another day. */
export function clockFrom(startsAt: number, at: number, timeZone: string) {
  const day = gameDateTime(at, timeZone).toPlainDate();
  const same = day.equals(gameDateTime(startsAt, timeZone).toPlainDate());
  return `${same ? "" : `${weekdayOf(day)} `}${clock(at, timeZone)}`;
}

function rangeLabel(
  start: Temporal.ZonedDateTime,
  end: Temporal.ZonedDateTime | null,
  zone: "none" | "short" | "exact",
  weekdayFirst = false,
) {
  const seconds = (date: Temporal.ZonedDateTime) =>
    date.epochMilliseconds / 1000;
  const show = (date: Temporal.ZonedDateTime) =>
    clock(seconds(date), date.timeZoneId);
  const named = (date: Temporal.ZonedDateTime, how = zone) =>
    how === "none"
      ? ""
      : `\u00a0${(how === "exact" ? zoneExact : zoneShort)(seconds(date), date.timeZoneId)}`;
  const first = weekdayFirst ? `${weekdayOf(start)} ` : "";
  const a = show(start);
  if (!end) return `${first}${a}${named(start)}`;
  const b = show(end);
  const overnight = !start.toPlainDate().equals(end.toPlainDate());
  // Over a change of the clocks one hour comes twice, and only the zone tells them apart.
  const changed = start.offsetNanoseconds !== end.offsetNanoseconds;
  const left =
    !changed && !overnight && a.slice(-2) === b.slice(-2) ? a.slice(0, -3) : a;
  const separator = overnight ? ` – ${weekdayOf(end)} ` : changed ? " – " : "–";
  return `${first}${left}${changed ? named(start, "exact") : ""}${separator}${b}${named(end, changed ? "exact" : zone)}`;
}

/** A zone written as an offset, "GMT+13", never breaks at its sign. */
export const oneZone = (words: string) =>
  words.replace(/GMT([+\u2212-])/gu, "GMT\u2060$1\u2060");

/** The event clock is always first, with its zone only for a reader in another.
 * Compare offsets at both endpoints, not time-zone names or today's offset,
 * especially over a daylight-saving change. */
export function calendarTime({
  startsAt,
  endsAt,
  timeZone,
  deviceZone = Temporal.Now.timeZoneId(),
}: CalendarTimeProps) {
  const start = gameDateTime(startsAt, timeZone);
  const end =
    endsAt != null && endsAt > startsAt ? gameDateTime(endsAt, timeZone) : null;
  const away = start.withTimeZone(deviceZone);
  const until = end?.withTimeZone(deviceZone) ?? null;
  const same =
    start.offsetNanoseconds === away.offsetNanoseconds &&
    end?.offsetNanoseconds === until?.offsetNanoseconds;
  return {
    local: rangeLabel(start, end, same ? "none" : "short"),
    visitor: same ? null : rangeLabel(away, until, "exact", true),
  };
}
