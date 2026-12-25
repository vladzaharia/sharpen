import { Temporal } from "@js-temporal/polyfill";
import { dayOfDate } from "../../../src/core/game-clock";

/** The hours that the board shows. An end that stands on its edge is open. */
export const FIRST = 5;
export const LAST = 25;
/** The least room between the two ends. */
const ROOM = 2;

export type IceDays = "any" | "weeknights" | "weekend";
/** When a person can skate on any day, in hours after its midnight. */
export type IceHours = { from: number; to: number; days: IceDays };
export type HoursEnd = "from" | "to";

export const anyHours: IceHours = { from: FIRST, to: LAST, days: "any" };
export const isAnyHours = ({ from, to, days }: IceHours) =>
  from <= FIRST && to >= LAST && days === "any";

/** Where an hour stands on the board, in percent. */
export const across = (hour: number) =>
  ((Math.min(LAST, Math.max(FIRST, hour)) - FIRST) / (LAST - FIRST)) * 100;

const midnight = (day: string, zone: string, days = 0) =>
  Temporal.PlainDate.from(day).add({ days }).toZonedDateTime(zone)
    .epochMilliseconds;

/** The hours searched past both ends of the board: the way there to an early skate and home from a late one. */
const SPILL = 12 * 3600_000;

/** What is searched for the skates of a board, within what the phone knows of the plans. */
export function searchPeriod(
  days: readonly string[],
  zone: string,
  { at, to }: { at: number; to: number },
  trip?: { end: number },
) {
  const last = midnight(days.at(-1) as string, zone, 1) + SPILL;
  return {
    start: Math.max(at, midnight(days[0] as string, zone) - SPILL),
    // A trip is searched to its end, also where that is past the board.
    end: Math.min(to, Math.max(last, trip?.end ?? 0)),
  };
}

/** Whether any of a board's days lie in what the phone knows. */
export const knowsDays = (
  days: readonly string[],
  zone: string,
  { at, to }: { at: number; to: number },
) =>
  Math.min(to, midnight(days.at(-1) as string, zone, 1)) >
  Math.max(at, midnight(days[0] as string, zone));

/** How far ahead ice can be found: up to the last day that the phone's plans reach into. */
export const beyondWords = (to: number, zone: string) => [
  "Ice can be",
  "searched until",
  dayOfDate(
    Temporal.Instant.fromEpochMilliseconds(to - 1)
      .toZonedDateTimeISO(zone)
      .toPlainDate(),
    null,
  ),
];

/** Whether a day is one of the board's, or of the month from its first to its last. */
export const onBoard = (day: string, days: readonly string[]) =>
  day >= (days[0] as string) && day <= (days.at(-1) as string);

const hoursOf = new Map<string, number>();

/** The clock's hours after the midnight of a day. One in the morning after it is 25. */
export function hourOf(day: string, ms: number, zone: string) {
  const key = `${day} ${ms} ${zone}`;
  const known = hoursOf.get(key);
  if (known !== undefined) return known;
  const at =
    Temporal.Instant.fromEpochMilliseconds(ms).toZonedDateTimeISO(zone);
  const { days } = Temporal.PlainDate.from(day).until(at.toPlainDate());
  const hour = days * 24 + at.hour + at.minute / 60;
  if (hoursOf.size > 4000) hoursOf.clear();
  hoursOf.set(key, hour);
  return hour;
}

/** 17 is "5 PM", 20.5 is "8:30 PM", 25 is "1 AM". */
export function hourWord(hour: number) {
  const minutes = Math.round(hour * 60);
  const of = Math.floor(minutes / 60) % 24;
  const rest = minutes % 60;
  return `${of % 12 || 12}${rest ? `:${String(rest).padStart(2, "0")}` : ""} ${of < 12 ? "AM" : "PM"}`;
}

/** For a time field: 25 is "01:00". */
export const hourField = (hour: number) => {
  const minutes = Math.round(hour * 60) % 1440;
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
};

/** What a time field says. A return up to one in the morning belongs to the evening before. */
export function fieldHour(value: string, end: HoursEnd) {
  const [hour = 0, minute = 0] = value.split(":").map(Number);
  const at = hour + minute / 60;
  return end === "to" && at <= LAST - 24 ? at + 24 : at;
}

export function dayFits(day: string, days: IceDays) {
  if (days === "any") return true;
  const weekend = Temporal.PlainDate.from(day).dayOfWeek > 5;
  return days === "weekend" ? weekend : !weekend;
}

/** Whether a trip from door to door lies in the hours. */
export const tripFits = (
  day: string,
  { leave, home }: { leave: number; home: number },
  { from, to, days }: IceHours,
) =>
  dayFits(day, days) &&
  (from <= FIRST || leave >= from) &&
  (to >= LAST || home <= to);

/** Moves one end, in half hours, and never past the other one. */
export function moveEnd(
  hours: IceHours,
  end: HoursEnd,
  hour: number,
): IceHours {
  const at = Math.round(hour * 2) / 2;
  return end === "from"
    ? { ...hours, from: Math.max(FIRST, Math.min(at, hours.to - ROOM)) }
    : { ...hours, to: Math.min(LAST, Math.max(at, hours.from + ROOM)) };
}

/** Where a key takes an end, or null when the key has no such meaning. */
export function keyHour(key: string, hour: number) {
  const step: Record<string, number> = {
    ArrowLeft: -0.5,
    ArrowDown: -0.5,
    ArrowRight: 0.5,
    ArrowUp: 0.5,
    PageDown: -2,
    PageUp: 2,
    Home: -LAST,
    End: LAST,
  };
  const by = step[key];
  return by === undefined ? null : hour + by;
}

const DAYS: Record<IceDays, string> = {
  any: "",
  weeknights: "Weeknights",
  weekend: "Weekend",
};

export function hoursWord(hours: IceHours) {
  if (isAnyHours(hours)) return "Any time";
  const { from, to, days } = hours;
  const time =
    from <= FIRST && to >= LAST
      ? ""
      : to >= LAST
        ? `After ${hourWord(from)}`
        : from <= FIRST
          ? `Home by ${hourWord(to)}`
          : `${hourWord(from)} to ${hourWord(to)}`;
  return [
    DAYS[days],
    days === "any"
      ? time
      : time.toLowerCase().replace(/[ap]m/g, (w) => w.toUpperCase()),
  ]
    .filter(Boolean)
    .join(", ");
}

/** A week or a day takes a skate that starts in it, however late the way home. A trip holds all of it. */
export const inPeriod = (
  range: { start: number; end: number },
  startsAt: number,
  period: { start: number; end: number },
  trip: boolean,
) =>
  range.start >= period.start &&
  (trip ? range.end : startsAt) <= period.end - (trip ? 0 : 1);
