import { Temporal } from "@js-temporal/polyfill";
import { DEFAULT_TIMEZONE } from "../zones";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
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

export const gameDateTime = (seconds: number, timeZone: string) =>
  Temporal.Instant.fromEpochMilliseconds(
    Math.floor(seconds * 1000),
  ).toZonedDateTimeISO(timeZone);

// App grants retain their plain-text punctuation. App screens keep AM or PM
// with the time and use the compact date without a comma.
type Format = "screen" | "context";

const monthDayOf = (date: Temporal.ZonedDateTime) =>
  `${MONTHS[date.month - 1]?.slice(0, 3)} ${date.day}`;

export function monthDay(seconds: number, timeZone = DEFAULT_TIMEZONE) {
  return monthDayOf(gameDateTime(seconds, timeZone));
}

const dayOf = (date: Temporal.ZonedDateTime, format: Format) =>
  `${DAYS[date.dayOfWeek - 1]}${format === "context" ? "," : ""} ${monthDayOf(date)}`;

export function dayLabel(seconds: number, timeZone = DEFAULT_TIMEZONE) {
  return dayOf(gameDateTime(seconds, timeZone), "screen");
}

export function gameDay(
  startsAt: number,
  now: number,
  timeZone: string,
  format: Format = "screen",
) {
  const game = gameDateTime(startsAt, timeZone);
  const days = gameDateTime(now, timeZone)
    .toPlainDate()
    .until(game.toPlainDate()).days;
  if (days === 0) return game.hour >= 18 ? "Tonight" : "Today";
  if (days === 1) return "Tomorrow";
  return dayOf(game, format);
}

export function clock(
  seconds: number,
  timeZone = DEFAULT_TIMEZONE,
  format: Format = "screen",
) {
  const zoned = gameDateTime(seconds, timeZone);
  const space = format === "context" ? " " : "\u00a0";
  return `${zoned.hour % 12 || 12}:${String(zoned.minute).padStart(2, "0")}${space}${
    zoned.hour < 12 ? "AM" : "PM"
  }`;
}

/** "September 2026" */
export function monthLabel(seconds: number, timeZone = DEFAULT_TIMEZONE) {
  const zoned = gameDateTime(seconds, timeZone);
  return `${MONTHS[zoned.month - 1]} ${zoned.year}`;
}
