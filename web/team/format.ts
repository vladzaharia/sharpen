import { Temporal } from "@js-temporal/polyfill";
import { DEFAULT_TIMEZONE } from "../../src/zones";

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

const at = (seconds: number, timeZone: string) =>
  Temporal.Instant.fromEpochMilliseconds(seconds * 1000).toZonedDateTimeISO(
    timeZone,
  );

/** "Sat Dec 12" */
export function dayLabel(seconds: number, timeZone = DEFAULT_TIMEZONE) {
  const zoned = at(seconds, timeZone);
  return `${DAYS[zoned.dayOfWeek - 1]} ${MONTHS[zoned.month - 1]?.slice(0, 3)} ${zoned.day}`;
}

/** "7:15 PM": the game's own wall clock, hours unpadded; a non-breaking space keeps AM and PM with the time. */
export function clock(seconds: number, timeZone = DEFAULT_TIMEZONE) {
  const zoned = at(seconds, timeZone);
  return `${zoned.hour % 12 || 12}:${String(zoned.minute).padStart(2, "0")}\u00a0${
    zoned.hour < 12 ? "AM" : "PM"
  }`;
}

/** "Mon Dec 7, 7:15 PM" */
export function stamp(seconds: number, timeZone = DEFAULT_TIMEZONE) {
  return `${dayLabel(seconds, timeZone)}, ${clock(seconds, timeZone)}`;
}

/** "September 2026" */
export function monthLabel(seconds: number, timeZone = DEFAULT_TIMEZONE) {
  const zoned = at(seconds, timeZone);
  return `${MONTHS[zoned.month - 1]} ${zoned.year}`;
}

/** "PT": the zone's name for a game date, without the daylight or standard variant. */
export function zoneLabel(timeZone: string, date?: string) {
  const day = date
    ? Temporal.PlainDate.from(date)
    : Temporal.Now.plainDateISO(timeZone);
  return (
    new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "shortGeneric" })
      .formatToParts(
        new Date(
          day.toZonedDateTime({ timeZone, plainTime: "12:00" })
            .epochMilliseconds,
        ),
      )
      .find((part) => part.type === "timeZoneName")?.value ?? timeZone
  );
}

/** "1 game", "2 games". */
export const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`;

/** "13:30" -> "1:30": the wall time a person typed, hours unpadded. */
const wall = (time: string) => {
  const [hour = 0, minute = "00"] = time.split(":");
  return `${Number(hour) % 12 || 12}:${minute}`;
};

/** The two readings of a time that happens twice, from the server's "Pick PDT or PST." */
export function foldChoices(time: string, names: string[]) {
  return [
    { value: names[0] ?? "", label: `${wall(time)} ${names[0]} (first)` },
    { value: names[1] ?? "", label: `${wall(time)} ${names[1]} (second)` },
  ];
}

/** The status badge key for a game called off; null when it stands. Cancelled and Postponed are neutral outcomes on every screen. */
export const calledOffKey = (status: string) =>
  status === "postponed"
    ? ("postponed" as const)
    : status === "cancelled"
      ? ("cancelled" as const)
      : null;

/** Whether a plain date (YYYY-MM-DD) is before today in the zone; today itself is not past. */
export const isPast = (
  date: string,
  seconds: number,
  timeZone = DEFAULT_TIMEZONE,
) => Temporal.PlainDate.compare(date, at(seconds, timeZone).toPlainDate()) < 0;

/** "Dec 12": a plain date as the server stores it (YYYY-MM-DD). */
export const dateLabel = (date: string) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
