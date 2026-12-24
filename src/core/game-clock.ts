import { Temporal } from "@js-temporal/polyfill";
import { DEFAULT_TIMEZONE } from "../zones";

/** Every date and time that a person reads is written here, in every app, on
 * the server and in Discord. `scripts/check-one-form.mjs` keeps it so. Times
 * are epoch seconds; `now` is passed in, never read. */

const DAYS = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

export const gameDateTime = (seconds: number, timeZone = DEFAULT_TIMEZONE) =>
  Temporal.Instant.fromEpochMilliseconds(
    Math.floor(seconds * 1000),
  ).toZonedDateTimeISO(timeZone);

/** A day without a time: "2026-12-26" as the server stores it, or a Temporal date. */
type Day =
  string | Pick<Temporal.PlainDate, "year" | "month" | "day" | "dayOfWeek">;
const dayFrom = (date: Day) =>
  typeof date === "string" ? Temporal.PlainDate.from(date) : date;
const yearOf = (date: Day, today?: Day) => {
  const { year } = dayFrom(date);
  return today === undefined || dayFrom(today).year === year ? "" : `, ${year}`;
};

/** "Sat", and "Saturday" when long. */
export const weekdayOf = (date: Day, long = false) => {
  const name = DAYS[dayFrom(date).dayOfWeek - 1] as string;
  return long ? name : name.slice(0, 3);
};
/** "Dec", and "December" when long. */
export const monthOf = (date: Day, long = false) => {
  const name = MONTHS[dayFrom(date).month - 1] as string;
  return long ? name : name.slice(0, 3);
};
/** "Dec 26", with the year when `today` stands in another one. */
export const dateLabel = (date: Day, today?: Day) =>
  `${monthOf(date)} ${dayFrom(date).day}${yearOf(date, today)}`;
/** "Sat Dec 26", with the year when `today` stands in another one. */
export const dayOfDate = (date: Day, today?: Day) =>
  `${weekdayOf(date)} ${dateLabel(date, today)}`;
/** "September 2026" */
export const monthAndYear = (date: Day) =>
  `${monthOf(date, true)} ${dayFrom(date).year}`;
/** "Dec 14 to Jan 3": the year stands once, at the end, when it is another one. */
export function dateRange(first: Day, last: Day, today?: Day) {
  const [from, to] = [dayFrom(first), dayFrom(last)];
  if (from.year !== to.year)
    return `${dateLabel(from)}, ${from.year} to ${dateLabel(to)}, ${to.year}`;
  return from.month === to.month && from.day === to.day
    ? dateLabel(from, today)
    : `${dateLabel(from)} to ${dateLabel(to, today)}`;
}

const at = (seconds: number | undefined, timeZone: string) =>
  seconds === undefined ? undefined : gameDateTime(seconds, timeZone);

/** "Dec 26", with the year when `now` stands in another one. */
export const monthDay = (
  seconds: number,
  timeZone = DEFAULT_TIMEZONE,
  now?: number,
) => dateLabel(gameDateTime(seconds, timeZone), at(now, timeZone));
/** "Sat Dec 26", with the year when `now` stands in another one. */
export const dayLabel = (
  seconds: number,
  timeZone = DEFAULT_TIMEZONE,
  now?: number,
) => dayOfDate(gameDateTime(seconds, timeZone), at(now, timeZone));
/** "Sat 26", where the month is plain to see. */
export const shortDay = (seconds: number, timeZone = DEFAULT_TIMEZONE) => {
  const date = gameDateTime(seconds, timeZone);
  return `${weekdayOf(date)} ${date.day}`;
};
/** "September 2026" */
export const monthLabel = (seconds: number, timeZone = DEFAULT_TIMEZONE) =>
  monthAndYear(gameDateTime(seconds, timeZone));

/** The hour from which a day is a night. */
const EVENING = 17;
/** How many days from `now` a time is, by the calendar of its place. */
export const daysAway = (seconds: number, now: number, timeZone: string) =>
  gameDateTime(now, timeZone)
    .toPlainDate()
    .until(gameDateTime(seconds, timeZone).toPlainDate()).days;
const nearDay = (seconds: number, now: number, timeZone: string) => {
  const days = daysAway(seconds, now, timeZone);
  if (days === 0)
    return gameDateTime(seconds, timeZone).hour >= EVENING
      ? "Tonight"
      : "Today";
  return days === 1 ? "Tomorrow" : undefined;
};
/** "Tonight" from 5 PM, "Today", "Tomorrow", else "Sat Dec 26". */
export const gameDay = (
  seconds: number,
  now: number,
  timeZone = DEFAULT_TIMEZONE,
) => nearDay(seconds, now, timeZone) ?? dayLabel(seconds, timeZone, now);
/** "Tonight", "Today", "Tomorrow", "Sun" while only one can be meant, else "Wed 23". */
export function dayWord(
  seconds: number,
  now: number,
  timeZone = DEFAULT_TIMEZONE,
) {
  const near = nearDay(seconds, now, timeZone);
  if (near) return near;
  const days = daysAway(seconds, now, timeZone);
  return days > 0 && days < 7
    ? weekdayOf(gameDateTime(seconds, timeZone))
    : shortDay(seconds, timeZone);
}

/** A mark of a time in plain text keeps an ordinary space, on a screen AM and
 * PM never leave the digits. */
type Format = "screen" | "context";
const clockWords = (hour: number, minute: number, format: Format) =>
  `${hour % 12 || 12}:${String(minute).padStart(2, "0")}${
    format === "context" ? " " : "\u00a0"
  }${hour < 12 ? "AM" : "PM"}`;
/** "7:15 PM", always with minutes. */
export function clock(
  seconds: number,
  timeZone = DEFAULT_TIMEZONE,
  format: Format = "screen",
) {
  const { hour, minute } = gameDateTime(seconds, timeZone);
  return clockWords(hour, minute, format);
}
/** "7:15 PM" from minutes after midnight. */
export const clockOfDay = (minutes: number, format: Format = "screen") =>
  clockWords(Math.floor(minutes / 60) % 24, minutes % 60, format);
/** The digits and the half of the day, for a clock face. */
export function clockParts(seconds: number, timeZone = DEFAULT_TIMEZONE) {
  const [time = "", suffix] = clock(seconds, timeZone).split("\u00a0");
  return { time, suffix: suffix as "AM" | "PM" };
}
/** "7:15–8:30 PM", "11:00 AM–12:30 PM". */
export function range(
  from: number,
  to: number,
  timeZone = DEFAULT_TIMEZONE,
  format: Format = "screen",
) {
  const [start, end] = [from, to].map((one) => clock(one, timeZone, format));
  return `${start?.slice(-2) === end?.slice(-2) ? start?.slice(0, -3) : start}–${end}`;
}
/** "Until 8:00 PM", with the weekday when it ends on another day. */
export const until = (
  seconds: number,
  now: number,
  timeZone = DEFAULT_TIMEZONE,
) =>
  `Until ${
    daysAway(seconds, now, timeZone) === 0
      ? ""
      : `${weekdayOf(gameDateTime(seconds, timeZone))} `
  }${clock(seconds, timeZone)}`;
/** "Sat Dec 26, 7:15 PM", with the year when `now` stands in another one. */
export const dayAndTime = (
  seconds: number,
  timeZone = DEFAULT_TIMEZONE,
  now?: number,
  format: Format = "screen",
) => `${dayLabel(seconds, timeZone, now)}, ${clock(seconds, timeZone, format)}`;

/** When something was done: "Today 3:45 PM", "Mon 3:45 PM" within the week,
 * then "Dec 14, 3:45 PM". */
export function moment(
  seconds: number,
  now: number,
  timeZone = DEFAULT_TIMEZONE,
) {
  const ago = -daysAway(seconds, now, timeZone);
  const time = clock(seconds, timeZone);
  if (ago === 0) return `Today ${time}`;
  return ago > 0 && ago < 7
    ? `${weekdayOf(gameDateTime(seconds, timeZone))} ${time}`
    : `${monthDay(seconds, timeZone, now)}, ${time}`;
}

/** "19 min", "1 h 15 min", "2 h". */
export function length(minutes: number) {
  const whole = Math.round(minutes);
  const [hours, rest] = [Math.floor(whole / 60), whole % 60];
  return (
    [hours && `${hours} h`, rest && `${rest} min`].filter(Boolean).join(" ") ||
    "0 min"
  );
}

const zones = new Map<string, Intl.DateTimeFormat>();
function zoneWord(
  seconds: number,
  timeZone: string,
  timeZoneName: "short" | "shortGeneric",
) {
  const key = `${timeZone}/${timeZoneName}`;
  let format = zones.get(key);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName });
    zones.set(key, format);
  }
  return (
    format
      .formatToParts(seconds * 1000)
      .find((part) => part.type === "timeZoneName")?.value ?? timeZone
  );
}
/** "PT", "MT": the zone as a reader says it. */
export const zoneShort = (seconds: number, timeZone: string) =>
  zoneWord(seconds, timeZone, "shortGeneric");
/** "PST" or "PDT", where the two must be told apart. */
export const zoneExact = (seconds: number, timeZone: string) =>
  zoneWord(seconds, timeZone, "short");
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

/** The Sunday of a date's week. */
export function weekStart(date: string | Temporal.PlainDate) {
  const day = Temporal.PlainDate.from(date);
  return day.subtract({ days: day.dayOfWeek % 7 });
}
