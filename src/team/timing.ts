import { Temporal } from "@js-temporal/polyfill";
import { InputError } from "../errors";

const CLOCK = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const QUIET_DAYS = 400;
const NOTICE_LEAD_SECONDS = 30 * 60;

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
    if (Temporal.PlainDateTime.compare(first.toPlainDateTime(), local) !== 0)
      throw new InputError(`That time doesn't exist on ${day}.`, "time");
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

const minutes = (clock: string) => {
  const [hour = 0, minute = 0] = clock.split(":").map(Number);
  return hour * 60 + minute;
};

/** The instant a local clock time falls on a date; validated boundaries never hit a gap or a fold. */
const boundary = (date: Temporal.PlainDate, clock: string, zone: string) => {
  const [hour = 0, minute = 0] = clock.split(":").map(Number);
  return seconds(
    date
      .toPlainDateTime({ hour, minute })
      .toZonedDateTime(zone, { disambiguation: "compatible" }),
  );
};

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
  const [s, e] = [minutes(quietStart), minutes(quietEnd)];
  const local = Temporal.Instant.fromEpochMilliseconds(
    instant * 1000,
  ).toZonedDateTimeISO(zone);
  const now = local.hour * 60 + local.minute;
  const quiet = s < e ? now >= s && now < e : s > e && (now >= s || now < e);
  if (!quiet) return instant;
  const day = local.toPlainDate();
  let end = boundary(day, quietEnd, zone);
  if (end <= instant) end = boundary(day.add({ days: 1 }), quietEnd, zone);
  if (latest === undefined || end <= latest) return end;
  let start = boundary(day, quietStart, zone);
  if (start > instant)
    start = boundary(day.subtract({ days: 1 }), quietStart, zone);
  return start - NOTICE_LEAD_SECONDS;
}
