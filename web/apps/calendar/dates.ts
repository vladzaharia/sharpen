import { Temporal } from "@js-temporal/polyfill";
import { clock, gameDateTime } from "../../../src/core/game-clock";
import type { CalendarRange } from "./model";
import { calendarSelection } from "./search";

export const calendarDay = (seconds: number, timeZone: string) =>
  gameDateTime(seconds, timeZone).toPlainDate().toString();

export const weekday = (date: Temporal.PlainDate) =>
  date.toLocaleString("en-US", { weekday: "short" });

export const dayButtonLabel = (date: Temporal.PlainDate) =>
  `${weekday(date)} ${date.day} ${date.toLocaleString("en-US", { month: "long", year: "numeric" })}`;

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

const formatters = new Map<string, Intl.DateTimeFormat>();
function zoneName(date: Temporal.ZonedDateTime, generic: boolean) {
  const key = `${date.timeZoneId}/${generic}`;
  let format = formatters.get(key);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", {
      timeZone: date.timeZoneId,
      timeZoneName: generic ? "shortGeneric" : "short",
    });
    formatters.set(key, format);
  }
  return (
    format
      .formatToParts(date.epochMilliseconds)
      .find((part) => part.type === "timeZoneName")?.value ?? date.timeZoneId
  );
}

/** "PT", "MT": the zone as a reader says it. */
export const zoneShort = (seconds: number, timeZone: string) =>
  zoneName(gameDateTime(seconds, timeZone), true);

/** The zone of a time, only when the reader's own clock says another. */
export function awayZone(
  seconds: number,
  timeZone: string,
  reader = Temporal.Now.timeZoneId(),
) {
  const there = gameDateTime(seconds, timeZone);
  return there.offsetNanoseconds ===
    there.withTimeZone(reader).offsetNanoseconds
    ? null
    : zoneShort(seconds, timeZone);
}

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
 * "6:30" and "to 7:30 PM PT". */
export function startAndEnd(
  startsAt: number,
  endsAt: number,
  timeZone: string,
) {
  const [start = "", half] = clock(startsAt, timeZone).split(/\s+/u);
  const ends = `to ${clockFrom(startsAt, endsAt, timeZone)} ${zoneShort(endsAt, timeZone)}`;
  return {
    start,
    rest: half && !ends.includes(half) ? `${half} ${ends}` : ends,
  };
}

/** A time of a plan that starts at `startsAt`, with the weekday when it falls on another day. */
export function clockFrom(startsAt: number, at: number, timeZone: string) {
  const day = gameDateTime(at, timeZone).toPlainDate();
  const same = day.equals(gameDateTime(startsAt, timeZone).toPlainDate());
  return `${same ? "" : `${weekday(day)} `}${clock(at, timeZone)}`;
}

function rangeLabel(
  start: Temporal.ZonedDateTime,
  end: Temporal.ZonedDateTime | null,
  visitor: boolean,
) {
  const show = (date: Temporal.ZonedDateTime) =>
    clock(date.epochMilliseconds / 1000, date.timeZoneId).replace(":00", "");
  const name = (date: Temporal.ZonedDateTime) => weekday(date.toPlainDate());
  const first = visitor ? `${name(start)} ` : "";
  const a = show(start);
  if (!end) return `${first}${a}\u00a0${zoneName(start, !visitor)}`;
  const b = show(end);
  const overnight = !start.toPlainDate().equals(end.toPlainDate());
  const changed = start.offsetNanoseconds !== end.offsetNanoseconds;
  const left =
    !changed && !overnight && a.slice(-2) === b.slice(-2) ? a.slice(0, -3) : a;
  const separator = overnight ? ` – ${name(end)} ` : changed ? " – " : "–";
  const before = changed ? ` ${zoneName(start, false)}` : "";
  return `${first}${left}${before}${separator}${b}\u00a0${zoneName(end, !visitor && !changed)}`;
}

/** The event clock is always first. Compare offsets at both endpoints, not
 * time-zone names or today's offset, especially over a daylight-saving change. */
export function calendarTime({
  startsAt,
  endsAt,
  timeZone,
  deviceZone = Temporal.Now.timeZoneId(),
}: CalendarTimeProps) {
  const start = gameDateTime(startsAt, timeZone);
  const end =
    endsAt != null && endsAt > startsAt ? gameDateTime(endsAt, timeZone) : null;
  const local = rangeLabel(start, end, false);
  if (deviceZone === timeZone) return { local, visitor: null };
  const away = start.withTimeZone(deviceZone);
  const until = end?.withTimeZone(deviceZone) ?? null;
  const same =
    start.offsetNanoseconds === away.offsetNanoseconds &&
    end?.offsetNanoseconds === until?.offsetNanoseconds;
  return { local, visitor: same ? null : rangeLabel(away, until, true) };
}
