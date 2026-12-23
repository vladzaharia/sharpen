import { Temporal } from "@js-temporal/polyfill";

const minutes = (clock: string) => {
  const [hour = 0, minute = 0] = clock.split(":").map(Number);
  return hour * 60 + minute;
};

/** The instant a local clock time falls on a date; validated boundaries never hit a gap or a fold. */
const boundary = (date: Temporal.PlainDate, clock: string, zone: string) => {
  const [hour = 0, minute = 0] = clock.split(":").map(Number);
  return Math.floor(
    date
      .toPlainDateTime({ hour, minute })
      .toZonedDateTime(zone, { disambiguation: "compatible" })
      .epochMilliseconds / 1000,
  );
};

/** The quiet hours `instant` falls in, as epoch seconds; null outside them. */
export function quietSpan(
  instant: number,
  zone: string,
  quietStart: string,
  quietEnd: string,
): { start: number; end: number } | null {
  const [s, e] = [minutes(quietStart), minutes(quietEnd)];
  const local = Temporal.Instant.fromEpochMilliseconds(
    instant * 1000,
  ).toZonedDateTimeISO(zone);
  const now = local.hour * 60 + local.minute;
  const quiet = s < e ? now >= s && now < e : s > e && (now >= s || now < e);
  if (!quiet) return null;
  const day = local.toPlainDate();
  let end = boundary(day, quietEnd, zone);
  if (end <= instant) end = boundary(day.add({ days: 1 }), quietEnd, zone);
  let start = boundary(day, quietStart, zone);
  if (start > instant)
    start = boundary(day.subtract({ days: 1 }), quietStart, zone);
  return { start, end };
}
