import { Temporal } from "@js-temporal/polyfill";
import { clockOfDay, dateLabel } from "./core/game-clock";
import { InputError, SkippedHour, UNREAD } from "./errors";
import { DEFAULT_TIMEZONE } from "./zones";

/** The time and the day, when the clocks jump over this local time. */
export function skippedHour(local: Temporal.PlainDateTime, timezone: string) {
  const real = local.toZonedDateTime(timezone).toPlainDateTime();
  if (real.equals(local)) return undefined;
  return {
    time: clockOfDay(local.hour * 60 + local.minute, "context"),
    day: dateLabel(local, Temporal.Now.plainDateISO(timezone)),
  };
}

export function parseLocalTime(
  input: string,
  timezone = DEFAULT_TIMEZONE,
): number {
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(input)) {
    throw new InputError(
      "Use YYYY-MM-DD for the date and HH:mm (24-hour time) for the time.",
      /^\d{4}-\d{2}-\d{2} /.test(input) ? "time" : "date",
      UNREAD,
    );
  }
  let skipped: ReturnType<typeof skippedHour>;
  try {
    const local = Temporal.PlainDateTime.from(input.replace(" ", "T"), {
      overflow: "reject",
    });
    skipped = skippedHour(local, timezone);
    const time = local.toZonedDateTime(timezone, { disambiguation: "reject" });
    return Math.floor(time.epochMilliseconds / 1000);
  } catch {
    const message =
      "That date or time is invalid or ambiguous during the daylight-saving change. Choose another time.";
    if (skipped) throw new SkippedHour(message, skipped);
    throw new InputError(message, "time");
  }
}

/** The local date of an instant in epoch seconds. */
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
