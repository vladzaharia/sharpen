import { Temporal } from "@js-temporal/polyfill";
import {
  clock,
  dayLabel,
  gameDateTime,
  monthLabel,
} from "../../src/core/game-clock";
import { DEFAULT_TIMEZONE } from "../../src/zones";

export { clock, dayLabel, monthLabel };

/** "Mon Dec 7, 7:15 PM" */
export function stamp(seconds: number, timeZone = DEFAULT_TIMEZONE) {
  return `${dayLabel(seconds, timeZone)}, ${clock(seconds, timeZone)}`;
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
) =>
  Temporal.PlainDate.compare(
    date,
    gameDateTime(seconds, timeZone).toPlainDate(),
  ) < 0;

export { dateLabel } from "../../src/copy";
