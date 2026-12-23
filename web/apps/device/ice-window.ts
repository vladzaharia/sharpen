import { Temporal } from "@js-temporal/polyfill";
import { parseLocalTime } from "../../../src/local-time";
import { minutes } from "../../../src/mobile/planner";

export type Interval = { start: number; end: number };
export type IcePeriod = "today" | "tomorrow" | "week" | Interval;

const local = (ms: number, zone: string) =>
  Temporal.Instant.fromEpochMilliseconds(ms).toZonedDateTimeISO(zone);

export function localMinute(ms: number, zone: string) {
  return local(ms, zone).toPlainDateTime().toString({ smallestUnit: "minute" });
}

/** The calendar opens the day under the player's finger. From Settings,
 * show the coming week so a late-night search includes tomorrow. */
export function initialPeriod(
  at: number,
  to: number,
  zone: string,
  day?: string,
): IcePeriod {
  if (!day) return "week";
  const today = local(at, zone).toPlainDate();
  const selected = Temporal.PlainDate.from(day);
  if (selected.equals(today)) return "today";
  if (selected.equals(today.add({ days: 1 }))) return "tomorrow";
  const start = selected.toZonedDateTime(zone).epochMilliseconds;
  if (start < at || start >= to) return "week";
  return {
    start,
    end: Math.min(
      to,
      selected.add({ days: 1 }).toZonedDateTime(zone).epochMilliseconds,
    ),
  };
}

/** Both ends refer to the club's clock. Midnight can be 23 or 25 hours away. */
export function periodBounds(
  period: IcePeriod,
  at: number,
  to: number,
  zone: string,
): Interval {
  if (typeof period === "object") return period;
  const day = local(at, zone).toPlainDate();
  const midnight = (days: number) =>
    day.add({ days }).toZonedDateTime(zone).epochMilliseconds;
  return {
    start: period === "tomorrow" ? midnight(1) : at,
    end: Math.min(
      to,
      midnight(period === "tomorrow" ? 2 : period === "week" ? 7 : 1),
    ),
  };
}

export function customPeriod(
  startTime: string,
  endTime: string,
  at: number,
  to: number,
  zone: string,
): Interval {
  const start = parseLocalTime(startTime, zone) * 1000;
  const end = parseLocalTime(endTime, zone) * 1000;
  if (end <= at) throw new Error("Choose a future return time.");
  if (end > to) throw new Error("Choose an earlier return time.");
  if (start >= end) throw new Error("Choose a later return time.");
  if (end > local(start, zone).add({ days: 7 }).epochMilliseconds)
    throw new Error("Choose up to seven days.");
  return { start, end };
}

export function nextDate(day: string) {
  return Temporal.PlainDate.from(day).add({ days: 1 }).toString();
}
