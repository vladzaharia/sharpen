import { Temporal } from "@js-temporal/polyfill";

export const FEED_HORIZON_DAYS = 14;

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/;

/** Local wall clock to epoch seconds. Throws on a malformed date or time; null only when the time does not exist or happens twice. */
export function zonedEpoch(
  date: string,
  time: string,
  timeZone: string,
): number | null {
  if (!DATE.test(date) || !TIME.test(time))
    throw new Error(`malformed local time: ${date} ${time}`);
  const local = Temporal.PlainDateTime.from(`${date}T${time}`);
  local.toZonedDateTime(timeZone);
  try {
    const zoned = local.toZonedDateTime(timeZone, { disambiguation: "reject" });
    return Math.floor(zoned.epochMilliseconds / 1000);
  } catch {
    return null;
  }
}

/** Splits a local date-time string (no offset) into date and time; throws when it is not a string with both. */
export function splitLocal(value: unknown): [string, string] {
  const [date, time] =
    typeof value === "string" ? value.split("T") : [undefined, undefined];
  if (!date || !time) throw new Error(`malformed local date-time: ${value}`);
  return [date, time];
}

/** Throws when two sessions of one rink share a ref. */
export function assertUniqueRefs(
  sessions: { rinkId: string; ref: string }[],
): void {
  const seen = new Set<string>();
  for (const { rinkId, ref } of sessions) {
    const key = `${rinkId}:${ref}`;
    if (seen.has(key)) throw new Error(`duplicate ref ${key}`);
    seen.add(key);
  }
}

/** The pack-local date of an instant. */
export function localDate(epochSeconds: number, timeZone: string): string {
  return Temporal.Instant.fromEpochMilliseconds(epochSeconds * 1000)
    .toZonedDateTimeISO(timeZone)
    .toPlainDate()
    .toString();
}

export function mondayOf(date: string): string {
  const day = Temporal.PlainDate.from(date);
  return day.subtract({ days: day.dayOfWeek - 1 }).toString();
}

export function addDays(date: string, days: number): string {
  return Temporal.PlainDate.from(date).add({ days }).toString();
}

/** Monday 00:00 to the next Monday 00:00 in the zone, epoch seconds. */
export function weekBounds(
  monday: string,
  timeZone: string,
): { start: number; end: number } {
  const first = Temporal.PlainDate.from(monday);
  if (first.dayOfWeek !== 1) throw new Error(`not a Monday: ${monday}`);
  const at = (day: Temporal.PlainDate) =>
    Math.floor(day.toZonedDateTime(timeZone).epochMilliseconds / 1000);
  return { start: at(first), end: at(first.add({ days: 7 })) };
}

/** A session whose local time is nonexistent or ambiguous is dropped and logged. */
export function logRejected(rinkId: string, ref: string) {
  console.warn(JSON.stringify({ event: "rink_session_rejected", rinkId, ref }));
}

/** Epoch seconds of 00:00 on a pack-local date. */
export const dayStart = (date: string, timeZone: string) =>
  Math.floor(
    Temporal.PlainDate.from(date).toZonedDateTime(timeZone).epochMilliseconds /
      1000,
  );
