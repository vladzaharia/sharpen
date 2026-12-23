import { Temporal } from "@js-temporal/polyfill";
import { quietSpan } from "../core/quiet-hours";
import { InputError, SkippedHour, UNREAD } from "../errors";
import { skippedHour } from "../local-time";

const CLOCK = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const QUIET_DAYS = 400;
const NOTICE_LEAD_SECONDS = 30 * 60;

/** A sub ask stops this long before the game. */
export const ASK_STOP_BEFORE = 30 * 60;
/** The earliest attendance can be recorded, before the scheduled start. */
export const ROLL_CALL_BEFORE = 18 * 3600;
/** An essential notice still goes inside quiet hours when the game starts sooner than this after they end. */
export const QUIET_ESSENTIAL_BEFORE = 60 * 60;
/** A sub ask still runs inside quiet hours when the game starts sooner than this after they end. */
export const QUIET_ASK_BEFORE = 3 * 60 * 60;

/** How long one person has to answer a sub ask in order, by elapsed time to the game: 3 h beyond 3 days, 60 min from 1 to 3 days, 20 min inside 24 h. */
export function askStep(startsAt: number, now: number): number {
  const lead = startsAt - now;
  if (lead > 3 * 86400) return 3 * 3600;
  if (lead >= 86400) return 3600;
  return 20 * 60;
}

const seconds = (zoned: Temporal.ZonedDateTime) =>
  Math.floor(zoned.epochMilliseconds / 1000);

function abbreviation(zoned: Temporal.ZonedDateTime) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: zoned.timeZoneId,
    timeZoneName: "short",
  }).formatToParts(zoned.epochMilliseconds);
  return parts.find((part) => part.type === "timeZoneName")?.value ?? "";
}

/**
 * A local date and time in a zone as epoch seconds (design 7.4, 8.4). A time
 * that does not exist or happens twice is refused; for a time that happens
 * twice `pick` ("earlier" or "later", or the zone's abbreviation such as PST) chooses one.
 */
export function localInstant(
  date: string,
  time: string,
  zone: string,
  pick?: string,
): number {
  if (!DATE.test(date) || !CLOCK.test(time))
    throw new InputError(
      "Use YYYY-MM-DD for the date and HH:mm (24-hour time) for the time.",
      DATE.test(date) ? "time" : "date",
      UNREAD,
    );
  let local: Temporal.PlainDateTime;
  try {
    local = Temporal.PlainDateTime.from(`${date}T${time}`, {
      overflow: "reject",
    });
  } catch {
    throw new InputError("That date doesn't exist.", "date");
  }
  try {
    return seconds(local.toZonedDateTime(zone, { disambiguation: "reject" }));
  } catch {
    const first = local.toZonedDateTime(zone, { disambiguation: "earlier" });
    const second = local.toZonedDateTime(zone, { disambiguation: "later" });
    const day = local.toPlainDate().toLocaleString("en-US", {
      month: "short",
      day: "numeric",
    });
    const skipped = skippedHour(local, zone);
    if (skipped)
      throw new SkippedHour(`That time doesn't exist on ${day}.`, skipped);
    const [a, b] = [abbreviation(first), abbreviation(second)];
    if (pick === "earlier" || pick === a) return seconds(first);
    if (pick === "later" || pick === b) return seconds(second);
    throw new InputError(
      `That time happens twice on ${day}. Pick ${a} or ${b}.`,
      "pick",
    );
  }
}

/** Quiet hours must convert on each of the next 400 days, so run-time conversions never meet a gap or a fold (design 3.4). */
export function validateQuietHours(
  start: unknown,
  end: unknown,
  zone: string,
  from: number = Math.floor(Date.now() / 1000),
): { quietStart: string; quietEnd: string } {
  for (const [field, value] of [
    ["quietStart", start],
    ["quietEnd", end],
  ] as const) {
    if (typeof value !== "string" || !CLOCK.test(value))
      throw new InputError("Pick another time.", field);
    const [hour = 0, minute = 0] = value.split(":").map(Number);
    const first = Temporal.Instant.fromEpochMilliseconds(from * 1000)
      .toZonedDateTimeISO(zone)
      .toPlainDate();
    for (let day = 0; day < QUIET_DAYS; day++)
      try {
        first
          .add({ days: day })
          .toPlainDateTime({ hour, minute })
          .toZonedDateTime(zone, { disambiguation: "reject" });
      } catch {
        throw new InputError(
          "Clocks change at this time. Pick another.",
          field,
        );
      }
  }
  return { quietStart: start as string, quietEnd: end as string };
}

/**
 * When a channel post or DM due at `instant` goes out (design 8.4): inside quiet
 * hours it waits for the end of them, unless that is later than `latest`, in
 * which case it goes 30 minutes before the quiet hours began.
 */
export function quietAdjust(
  instant: number,
  latest: number | undefined,
  zone: string,
  quietStart: string,
  quietEnd: string,
): number {
  const span = quietSpan(instant, zone, quietStart, quietEnd);
  if (!span) return instant;
  if (latest === undefined || span.end <= latest) return span.end;
  return span.start - NOTICE_LEAD_SECONDS;
}
