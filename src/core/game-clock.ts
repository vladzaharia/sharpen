import { Temporal } from "@js-temporal/polyfill";
import { DEFAULT_TIMEZONE } from "../zones.ts";

/** Every date and time that a person reads is written here, in every app, on
 * the server and in Discord. `scripts/check-one-form.mjs` keeps it so. Times
 * are epoch seconds; `now` and the reader's zone are passed in, never read. */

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
/** Null for a text that is not a date: a stored value never ends a page, and
 * every word of it is then empty. */
const dayFrom = (date: Day) => {
  if (typeof date !== "string") return date;
  try {
    return Temporal.PlainDate.from(date);
  } catch {
    return null;
  }
};
/** Every function below that can leave the year out asks for today. `null`
 * says that the year is left out on purpose. */
type Today = Day | null;
/** The year is said only for a date 300 days or more from today, before or
 * after: nearer than that there is one date the words can mean. */
const NEAR_DAYS = 300;
const yearOf = (day: Exclude<Day, string>, today: Today) => {
  const now = today === null ? null : dayFrom(today);
  if (now === null) return "";
  const days = Temporal.PlainDate.from(now).until(day, {
    largestUnit: "days",
  }).days;
  return Math.abs(days) < NEAR_DAYS ? "" : `, ${day.year}`;
};

/** "Sat", and "Saturday" when long. */
export const weekdayOf = (date: Day, long = false) => {
  const day = dayFrom(date);
  const name = day ? (DAYS[day.dayOfWeek - 1] as string) : "";
  return long ? name : name.slice(0, 3);
};
/** "Dec", and "December" when long. */
export const monthOf = (date: Day, long = false) => {
  const day = dayFrom(date);
  const name = day ? (MONTHS[day.month - 1] as string) : "";
  return long ? name : name.slice(0, 3);
};
/** "Dec 26", with the year when it is far from `today`. */
export const dateLabel = (date: Day, today: Today) => {
  const day = dayFrom(date);
  return day ? `${monthOf(day)} ${day.day}${yearOf(day, today)}` : "";
};
/** "Sat Dec 26", with the year when it is far from `today`. */
export const dayOfDate = (date: Day, today: Today) =>
  dayFrom(date) ? `${weekdayOf(date)} ${dateLabel(date, today)}` : "";
/** "September 2026" */
export const monthAndYear = (date: Day) => {
  const day = dayFrom(date);
  return day ? `${monthOf(day, true)} ${day.year}` : "";
};
/** "Dec 14 to Jan 3". Far from today the year stands once, at the end; a range
 * over two years says both when either end is far, or without a today. */
export function dateRange(first: Day, last: Day, today: Today) {
  const [from, to] = [dayFrom(first), dayFrom(last)];
  if (!from || !to) return "";
  if (
    from.year !== to.year &&
    (today === null || yearOf(from, today) || yearOf(to, today))
  )
    return `${dateLabel(from, null)}, ${from.year} to ${dateLabel(to, null)}, ${to.year}`;
  return from.month === to.month && from.day === to.day
    ? dateLabel(from, today)
    : `${dateLabel(from, null)} to ${dateLabel(to, today)}`;
}

const at = (seconds: number | null, timeZone: string) =>
  seconds === null ? null : gameDateTime(seconds, timeZone);

/** "Dec 26", with the year when it is far from `now`. */
export const monthDay = (
  seconds: number,
  now: number | null,
  timeZone = DEFAULT_TIMEZONE,
) => dateLabel(gameDateTime(seconds, timeZone), at(now, timeZone));
/** "Sat Dec 26", with the year when it is far from `now`. */
export const dayLabel = (
  seconds: number,
  now: number | null,
  timeZone = DEFAULT_TIMEZONE,
) => dayOfDate(gameDateTime(seconds, timeZone), at(now, timeZone));
/** "Sat 26", where the month is plain to see. */
export const shortDay = (seconds: number, timeZone = DEFAULT_TIMEZONE) => {
  const date = gameDateTime(seconds, timeZone);
  return `${weekdayOf(date)} ${date.day}`;
};
/** The word over the number of a row's day block: "Sat", and "Sat, Feb" when
 * the day stands in another month than `now`. */
export const blockWeekday = (
  seconds: number,
  now: number,
  timeZone = DEFAULT_TIMEZONE,
) => {
  const date = gameDateTime(seconds, timeZone);
  const here = gameDateTime(now, timeZone);
  return date.month === here.month && date.year === here.year
    ? weekdayOf(date)
    : `${weekdayOf(date)}, ${monthOf(date)}`;
};
/** "September 2026" */
export const monthLabel = (seconds: number, timeZone = DEFAULT_TIMEZONE) =>
  monthAndYear(gameDateTime(seconds, timeZone));

/** The hour from which a day is a night. */
const EVENING = 17;
/** What starts before this hour belongs to the night before. */
export const LATE_NIGHT = 5;
/** "Tonight" from 5 PM until 5 AM, "Today" by day. */
export const nightWord = (seconds: number, timeZone = DEFAULT_TIMEZONE) => {
  const { hour } = gameDateTime(seconds, timeZone);
  return hour >= LATE_NIGHT && hour < EVENING ? "Today" : "Tonight";
};
/** Today by the calendar of a place. */
export const today = (timeZone = DEFAULT_TIMEZONE) =>
  Temporal.Now.plainDateISO(timeZone);
/** How many days from `now` a time is, by the calendar of its place. */
export const daysAway = (seconds: number, now: number, timeZone: string) =>
  gameDateTime(now, timeZone)
    .toPlainDate()
    .until(gameDateTime(seconds, timeZone).toPlainDate()).days;
const nearDay = (seconds: number, now: number, timeZone: string) => {
  const days = daysAway(seconds, now, timeZone);
  const small = gameDateTime(seconds, timeZone).hour < LATE_NIGHT;
  // Whoever looks in the small hours is still in the night before.
  const up = gameDateTime(now, timeZone).hour >= LATE_NIGHT;
  if (days === 0)
    // In the morning, last night's small hours are today's.
    return small && up ? "Today" : nightWord(seconds, timeZone);
  // 12:15 AM is still tonight for whoever looks the evening before.
  return days === 1 ? (small && up ? "Tonight" : "Tomorrow") : undefined;
};
/** "Tonight" from 5 PM until 5 AM, "Today", "Tomorrow", else "Sat Dec 26". */
export const gameDay = (
  seconds: number,
  now: number,
  timeZone = DEFAULT_TIMEZONE,
) => nearDay(seconds, now, timeZone) ?? dayLabel(seconds, now, timeZone);
/** "Tonight", "Today", "Tomorrow", "Sun" within the six days to come, "Wed 23"
 * within the six days past of this month, else "Jan 27". */
export function dayWord(
  seconds: number,
  now: number,
  timeZone = DEFAULT_TIMEZONE,
) {
  const near = nearDay(seconds, now, timeZone);
  if (near) return near;
  const days = daysAway(seconds, now, timeZone);
  const date = gameDateTime(seconds, timeZone);
  if (days > 0 && days < 7) return weekdayOf(date);
  return Math.abs(days) < 7 && date.month === gameDateTime(now, timeZone).month
    ? shortDay(seconds, timeZone)
    : monthDay(seconds, now, timeZone);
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
  const sameHalf =
    start?.slice(-2) === end?.slice(-2) && daysAway(to, from, timeZone) === 0;
  return `${sameHalf ? start?.slice(0, -3) : start}–${end}`;
}
/** "Until 8:00 PM", with the weekday when it ends on another day of the week
 * around now, and the date past that. */
export function until(
  seconds: number,
  now: number,
  timeZone = DEFAULT_TIMEZONE,
) {
  const days = daysAway(seconds, now, timeZone);
  const day =
    days === 0
      ? ""
      : Math.abs(days) < 7
        ? `${weekdayOf(gameDateTime(seconds, timeZone))} `
        : `${monthDay(seconds, now, timeZone)}, `;
  return `Until ${day}${clock(seconds, timeZone)}`;
}
/** "Sat Dec 26, 7:15 PM", with the year when `now` stands in another one. */
export const dayAndTime = (
  seconds: number,
  now: number | null,
  timeZone = DEFAULT_TIMEZONE,
  format: Format = "screen",
) => `${dayLabel(seconds, now, timeZone)}, ${clock(seconds, timeZone, format)}`;

/** When something was done: "Today 3:45 PM", "Mon 3:45 PM" within the week,
 * then "Dec 14, 3:45 PM". A planned time of the next day is "Tomorrow". */
export function moment(
  seconds: number,
  now: number,
  timeZone = DEFAULT_TIMEZONE,
) {
  const ago = -daysAway(seconds, now, timeZone);
  const time = clock(seconds, timeZone);
  if (ago === 0) return `Today ${time}`;
  if (ago === -1) return `Tomorrow ${time}`;
  return ago > 0 && ago < 7
    ? `${weekdayOf(gameDateTime(seconds, timeZone))} ${time}`
    : `${monthDay(seconds, now, timeZone)}, ${time}`;
}

/** "19 min", "1 h 15 min", "2 h". */
export function length(minutes: number) {
  const whole = Math.max(0, Math.round(minutes));
  const [hours, rest] = [Math.floor(whole / 60), whole % 60];
  return (
    [hours && `${hours} h`, rest && `${rest} min`].filter(Boolean).join(" ") ||
    "0 min"
  );
}

/** To somebody who asked too often, with the wait the server named. */
export const tryIn = (milliseconds = 60_000) =>
  milliseconds < 60_000
    ? "Try again in a moment."
    : `Try again in ${length(Math.ceil(milliseconds / 60_000))}.`;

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
export function awayZone(seconds: number, timeZone: string, reader: string) {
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

const DISCORD_STYLES: Record<string, Intl.DateTimeFormatOptions> = {
  t: { timeStyle: "short" },
  T: { timeStyle: "medium" },
  d: { dateStyle: "short" },
  D: { dateStyle: "long" },
  f: { dateStyle: "medium", timeStyle: "short" },
  F: { dateStyle: "full", timeStyle: "short" },
};
/** What Discord itself shows for `<t:…>`, for the example of a post. */
export function discordStamp(
  seconds: number,
  style: string,
  now: number,
  timeZone: string,
) {
  if (style !== "R")
    return new Intl.DateTimeFormat("en-US", {
      ...DISCORD_STYLES[style],
      timeZone,
    }).format(seconds * 1000);
  const away = seconds - now;
  const [unit, size] =
    Math.abs(away) >= 86400
      ? (["day", 86400] as const)
      : Math.abs(away) >= 3600
        ? (["hour", 3600] as const)
        : (["minute", 60] as const);
  return new Intl.RelativeTimeFormat("en", { numeric: "always" }).format(
    Math.round(away / size),
    unit,
  );
}
