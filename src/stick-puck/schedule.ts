import { Temporal } from "@js-temporal/polyfill";
import type { SpSettings } from "./settings";
import { addDays, localDate, mondayOf, weekBounds } from "./time";
import type { Pack } from "./types";

const HOUR = 3_600_000;

/** When a week's posts go out (epoch ms): the post day before its Monday, at the post hour in the server zone. */
export function publishAt(
  monday: string,
  postDay: number,
  postHour: number,
  serverZone: string,
): number {
  const day = addDays(monday, -((8 - postDay) % 7));
  // A time the bot computes, not one a person typed: a skipped hour moves forward, a repeated one takes the first.
  return Temporal.PlainDateTime.from(
    `${day}T${String(postHour).padStart(2, "0")}:00`,
  ).toZonedDateTime(serverZone, { disambiguation: "compatible" })
    .epochMilliseconds;
}

/** The Mondays of the weeks around now: this one, the next and the one after. */
export const weekStarts = (now: number, pack: Pack) => {
  const current = mondayOf(localDate(Math.floor(now / 1000), pack.timeZone));
  return [current, addDays(current, 7), addDays(current, 14)];
};

/** Weeks whose post time has come and that have not ended. */
export function dueWeeks(
  now: number,
  s: SpSettings,
  pack: Pack,
  serverZone: string,
): string[] {
  return weekStarts(now, pack).filter(
    (monday) =>
      publishAt(monday, s.postDay, s.postHour, serverZone) <= now &&
      now < weekBounds(monday, pack.timeZone).end * 1000,
  );
}

/** The current week, plus the next from an hour before its post time. */
export function pullWeeks(
  now: number,
  s: SpSettings,
  pack: Pack,
  serverZone: string,
): string[] {
  const [current, next] = weekStarts(now, pack) as [string, string];
  const weeks = [current];
  if (now >= publishAt(next, s.postDay, s.postHour, serverZone) - HOUR)
    weeks.push(next);
  return weeks;
}
