import { Temporal } from "@js-temporal/polyfill";

export const defaultZone = "America/Los_Angeles";
export const minimum = "0001-01-01";
export const maximum = "9999-12-31";

export function plainDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value < minimum || value > maximum)
    return null;
  try {
    return Temporal.PlainDate.from(value, { overflow: "reject" });
  } catch {
    return null;
  }
}

/** Epoch seconds for an explicit club clock reading. Never infer an offset or use the device zone. */
export function localSeconds(
  date: string,
  time: string,
  timeZone = defaultZone,
) {
  const day = plainDate(date);
  if (!day || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) return null;
  try {
    return (
      day.toPlainDateTime(time).toZonedDateTime(timeZone, {
        disambiguation: "reject",
      }).epochMilliseconds / 1000
    );
  } catch {
    return null;
  }
}

/** Explain rejected clock readings without accepting a fallback instant. */
export function clockIssue(date: string, time: string, timeZone = defaultZone) {
  if (localSeconds(date, time, timeZone) !== null) return "";
  const day = plainDate(date);
  if (!day) return "Choose a valid date.";
  try {
    const wall = day.toPlainDateTime(time);
    const earlier = wall.toZonedDateTime(timeZone, {
      disambiguation: "earlier",
    });
    return earlier.toPlainDateTime().equals(wall)
      ? "This time occurs twice. Choose another."
      : "Clocks skip this time. Choose another.";
  } catch {
    return "Check the time zone.";
  }
}
