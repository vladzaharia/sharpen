import { Temporal } from "@js-temporal/polyfill";
import {
  awayZone,
  blockWeekday,
  clock,
  dateLabel,
  dayAndTime,
  dayLabel,
  monthLabel,
  zoneShort,
} from "../../src/core/game-clock";

export { blockWeekday, clock, dateLabel, dayLabel, monthLabel };

/** "Mon Dec 7, 7:15 PM" */
export const stamp = dayAndTime;

/** "PT": the zone's name for a game date, without the daylight or standard variant. */
export const zoneLabel = (timeZone: string, date?: string) =>
  zoneShort(
    (date
      ? Temporal.PlainDate.from(date)
      : Temporal.Now.plainDateISO(timeZone)
    ).toZonedDateTime({ timeZone, plainTime: "12:00" }).epochMilliseconds /
      1000,
    timeZone,
  );

/** The zone that stands at a time field's end, only for a reader who is in another one. */
export const fieldZone = (timeZone: string, date?: string) =>
  awayZone(
    (date && /^\d{4}-\d{2}-\d{2}$/.test(date)
      ? Temporal.PlainDate.from(date)
      : Temporal.Now.plainDateISO(timeZone)
    ).toZonedDateTime({ timeZone, plainTime: "12:00" }).epochMilliseconds /
      1000,
    timeZone,
    Temporal.Now.timeZoneId(),
  ) ?? undefined;

/** "1 game", "2 games". */
export const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`;

/** "13:30" -> "1:30": the wall time a person typed, hours unpadded. */
export const wall = (time: string) => {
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

/** The kinds of game that can be added, in the order every app offers them. */
export const GAME_KINDS = [
  { value: "game", label: "Game" },
  { value: "scrimmage", label: "Scrimmage" },
  { value: "practice", label: "Practice" },
] as const;

/** The day a new game or event starts on when none was picked: the coming Saturday. */
export const comingDay = (today: string) => {
  const from = Temporal.PlainDate.from(today);
  return from.add({ days: (6 - from.dayOfWeek + 7) % 7 || 7 }).toString();
};
