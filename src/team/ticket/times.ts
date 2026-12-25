import { Temporal } from "@js-temporal/polyfill";
import {
  clock as clockOf,
  dayAndTime,
  LATE_NIGHT,
  nightWord,
  shortDay,
  weekdayOf,
} from "../../core/game-clock";
import { HERO_FROM_HOUR } from "../../player/timing";

/** The numbers that are a guess, together so that a season can correct them. Seconds, unless the name says otherwise. */
export const SETTLE_MS = 5_000;
export const SETTLE_MOST_MS = 15_000;
export const MOVED_AGAIN = 10 * 60;
export const NIGHT_BEFORE_LEAVING = 30 * 60;
export const SCORE_MISSING = 45 * 60;
export const SPOT_UNTIL = 2 * 60 * 60;
export const EDITED_FOR = 14 * 24 * 60 * 60;
/** How long a ticket says that its game moved. */
export const MOVED_FOR = 48 * 60 * 60;

const AFTERNOON = 15;

const zoned = (at: number, timeZone: string) =>
  Temporal.Instant.fromEpochMilliseconds(at * 1000).toZonedDateTimeISO(
    timeZone,
  );
const seconds = (at: Temporal.ZonedDateTime) =>
  Math.floor(at.epochMilliseconds / 1000);
/** The evening a time belongs to: 12:15 AM is still the night before. */
const evening = (at: number, timeZone: string) => {
  const there = zoned(at, timeZone);
  return there.hour < LATE_NIGHT
    ? there.toPlainDate().subtract({ days: 1 })
    : there.toPlainDate();
};
const onDay = (date: Temporal.PlainDate, hour: number, timeZone: string) =>
  seconds(
    date.toZonedDateTime({
      timeZone,
      plainTime: Temporal.PlainTime.from({ hour }),
    }),
  );

/** The midnight the game's evening starts on: before it the game is tomorrow's. */
export const gameDayFrom = (startsAt: number, timeZone: string) =>
  onDay(evening(startsAt, timeZone), 0, timeZone);

/** The hour of the evening's day from which a player can be running late for a game. */
export const lateFrom = (startsAt: number, timeZone: string) =>
  onDay(evening(startsAt, timeZone), HERO_FROM_HOUR, timeZone);

/** "Tonight", "Today" for a game in daylight, "Tomorrow" the evening before an early one. */
export function eveningWord(startsAt: number, timeZone: string, now: number) {
  if (now < gameDayFrom(startsAt, timeZone)) return "Tomorrow";
  return nightWord(startsAt, timeZone);
}

/** "9:30 PM" */
export const clock = (at: number, timeZone: string) =>
  clockOf(at, timeZone, "context");
/** "Wed 23" */
export const dayDate = shortDay;
/** "Thu" */
export const weekday = (at: number, timeZone: string) =>
  weekdayOf(zoned(at, timeZone));
/** "Thu 9:30 PM" */
export const dayClock = (at: number, timeZone: string) =>
  `${weekday(at, timeZone)} ${clock(at, timeZone)}`;
/** "Thu Dec 17, 9:30 PM" */
export const dateClock = (at: number, timeZone: string) =>
  dayAndTime(at, Date.now() / 1000, timeZone, "context");

export const sameEvening = (a: number, b: number, timeZone: string) =>
  evening(a, timeZone).equals(evening(b, timeZone));

/** Whether two times are on one date. A move to another date asks for the answers again. */
export const sameDate = (a: number, b: number, timeZone: string) =>
  zoned(a, timeZone).toPlainDate().equals(zoned(b, timeZone).toPlainDate());

/**
 * When the week ends and the night begins: noon of the game's day, or earlier that day when the lines go out.
 * A game before 3:00 PM begins at 6:00 PM the evening before. Lines that go out on an earlier day change nothing.
 */
export function nightFrom(
  startsAt: number,
  timeZone: string,
  linesOut: number | null = null,
): number {
  const day = evening(startsAt, timeZone);
  const early =
    zoned(startsAt, timeZone).toPlainDate().equals(day) &&
    zoned(startsAt, timeZone).hour < AFTERNOON;
  const on = early ? day.subtract({ days: 1 }) : day;
  const usual = onDay(on, early ? 18 : 12, timeZone);
  return linesOut !== null &&
    linesOut >= onDay(on, 0, timeZone) &&
    linesOut < usual
    ? linesOut
    : usual;
}
