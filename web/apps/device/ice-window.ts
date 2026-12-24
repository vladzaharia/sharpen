import { Temporal } from "@js-temporal/polyfill";
import { parseLocalTime } from "../../../src/local-time";

export type Interval = { start: number; end: number };

const local = (ms: number, zone: string) =>
  Temporal.Instant.fromEpochMilliseconds(ms).toZonedDateTimeISO(zone);

export function localMinute(ms: number, zone: string) {
  return local(ms, zone).toPlainDateTime().toString({ smallestUnit: "minute" });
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
