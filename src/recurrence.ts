import { Temporal } from "@js-temporal/polyfill";
import { InputError } from "./errors";
import { parseLocalTime } from "./local-time";

export const LEAD_DAYS_REFUSAL =
  "Choose an announcement lead time from 0 to 60 days.";

/** Days before a session to announce it: a whole number from 0 to 60. */
export function leadDays(days: unknown): number {
  if (
    typeof days !== "number" ||
    !Number.isInteger(days) ||
    days < 0 ||
    days > 60
  )
    throw new InputError(LEAD_DAYS_REFUSAL);
  return days;
}

export type Frequency = "daily" | "weekly" | "monthly" | "yearly";
export type RepeatRule = {
  frequency: Frequency;
  interval: number;
  weekdays?: number[];
  monthly?: "date" | "weekday";
  end:
    | { kind: "never" }
    | { kind: "count"; count: number }
    | { kind: "date"; date: string };
};

export function parseRepeat(value: unknown, start: string): RepeatRule {
  if (!value || typeof value !== "object")
    throw new InputError("Choose a repeat pattern.");
  const r = value as RepeatRule;
  if (
    !["daily", "weekly", "monthly", "yearly"].includes(r.frequency) ||
    !Number.isInteger(r.interval) ||
    r.interval < 1 ||
    r.interval > 99
  )
    throw new InputError("Choose a repeat interval from 1 to 99.");
  if (
    r.frequency === "weekly" &&
    (!Array.isArray(r.weekdays) ||
      !r.weekdays.length ||
      r.weekdays.length > 7 ||
      r.weekdays.some((d) => !Number.isInteger(d) || d < 1 || d > 7))
  )
    throw new InputError("Choose at least one weekday.");
  if (
    r.frequency === "monthly" &&
    r.monthly !== "weekday" &&
    r.monthly !== "date"
  )
    throw new InputError("Choose a monthly pattern.");
  if (!r.end || !["date", "count", "never"].includes(r.end.kind))
    throw new InputError("Choose when the series ends.");
  if (
    r.end.kind === "count" &&
    (!Number.isInteger(r.end.count) || r.end.count < 1 || r.end.count > 9999)
  )
    throw new InputError("Choose 1 to 9999 occurrences.");
  if (r.end.kind === "date") {
    try {
      if (
        !/^\d{4}-\d{2}-\d{2}$/.test(r.end.date) ||
        Temporal.PlainDate.compare(r.end.date, start) < 0
      )
        throw new Error();
    } catch {
      throw new InputError("Choose an end date on or after the first date.");
    }
  }
  return r;
}

// Find a matching civil date without adding fixed 24-hour intervals across DST.
export function nextDate(
  anchor: string,
  cursor: string,
  rule: RepeatRule,
): string | undefined {
  const start = Temporal.PlainDate.from(anchor);
  const from = Temporal.PlainDate.from(cursor < anchor ? anchor : cursor);
  const days = start.until(from).days;
  let next: Temporal.PlainDate;
  if (rule.frequency === "daily")
    next = start.add({ days: Math.ceil(days / rule.interval) * rule.interval });
  else if (rule.frequency === "weekly") {
    const week = start.subtract({ days: start.dayOfWeek - 1 });
    const span = 7 * rule.interval;
    const cycle = week.add({
      days: Math.floor(week.until(from).days / span) * span,
    });
    const offsets = [...new Set(rule.weekdays)].sort((a, b) => a - b);
    const choices = offsets.map((d) => cycle.add({ days: d - 1 }));
    next =
      choices.find((d) => Temporal.PlainDate.compare(d, from) >= 0) ??
      cycle.add({ days: span + (offsets[0] ?? start.dayOfWeek) - 1 });
  } else {
    const months = rule.interval * (rule.frequency === "yearly" ? 12 : 1);
    const delta = (from.year - start.year) * 12 + from.month - start.month;
    let month = start
      .with({ day: 1 })
      .add({ months: Math.floor(delta / months) * months });
    for (;;) {
      const day =
        rule.frequency === "monthly" && rule.monthly === "weekday"
          ? 1 +
            ((start.dayOfWeek - month.dayOfWeek + 7) % 7) +
            7 * Math.floor((start.day - 1) / 7)
          : start.day;
      if (day <= month.daysInMonth) {
        const candidate = month.with({ day });
        if (Temporal.PlainDate.compare(candidate, from) >= 0) {
          next = candidate;
          break;
        }
      }
      month = month.add({ months });
    }
  }
  const value = next.toString();
  return rule.end.kind === "date" && value > rule.end.date ? undefined : value;
}

export function addCalendarDays(date: string, days: number) {
  return Temporal.PlainDate.from(date).add({ days }).toString();
}
function dateOffset(start: string, end: string) {
  return Temporal.PlainDate.from(start).until(end).days;
}

export type RepeatSchedule = {
  anchor: string;
  time: string;
  timeZone?: string;
  opening: string;
  rule: RepeatRule;
};

export function nextOccurrence(
  { anchor, time, timeZone, opening, rule }: RepeatSchedule,
  cursor: string,
) {
  let date = nextDate(anchor, cursor, rule);
  while (date) {
    try {
      const startsAt = parseLocalTime(`${date} ${time}`, timeZone);
      const publicAt = opening
        ? parseLocalTime(
            `${addCalendarDays(opening.slice(0, 10), dateOffset(anchor, date))} ${opening.slice(11)}`,
            timeZone,
          )
        : null;
      return { date, startsAt, publicAt };
    } catch (error) {
      // Reject the operator's initial time. Skip generated DST gaps and folds.
      if (date === anchor) throw error;
    }
    date = nextDate(anchor, addCalendarDays(date, 1), rule);
  }
}
