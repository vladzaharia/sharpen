import { Temporal } from "@js-temporal/polyfill";

export const defaultZone = "America/Los_Angeles";
export const minimum = "0001-01-01";
export const maximum = "9999-12-31";

export type DateRange = { start: string; end: string };
export type DateLimits = {
  min?: string;
  max?: string;
  unavailableDates?: readonly string[];
};
export type DateChoice =
  | { mode?: "single"; value: string; onValueChange: (date: string) => void }
  | {
      mode: "range";
      value: DateRange;
      onValueChange: (dates: DateRange) => void;
    };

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

export function unavailable(date: string, limits: DateLimits) {
  return (
    date < (limits.min ?? minimum) ||
    date > (limits.max ?? maximum) ||
    !!limits.unavailableDates?.includes(date)
  );
}

export function crossesUnavailable(
  start: string,
  end: string,
  dates?: readonly string[],
) {
  const [first, last] = start < end ? [start, end] : [end, start];
  return !!dates?.some((day) => day >= first && day <= last);
}

export function rangeIssue({ start, end }: DateRange, limits: DateLimits) {
  if (!start || !end) return "";
  if (start > end) return "Choose an end on or after the start.";
  if (crossesUnavailable(start, end, limits.unavailableDates))
    return "These dates include a closed day.";
  return "";
}
