import { Temporal } from "@js-temporal/polyfill";
import { dayOfDate } from "./core/game-clock.ts";
import { DEFAULT_TIMEZONE } from "./zones.ts";

/** Puck drop of the game on the home page. */
const PUCK_DROP = "21:30";

/** The Thursday of that game: this week's until the puck drops, then the next. */
export function comingThursday(now: Temporal.ZonedDateTime) {
  const thursday = now.toPlainDate().add({ days: (11 - now.dayOfWeek) % 7 });
  const start = thursday.toZonedDateTime({
    timeZone: now.timeZoneId,
    plainTime: PUCK_DROP,
  });
  return Temporal.ZonedDateTime.compare(now, start) < 0
    ? thursday
    : thursday.add({ days: 7 });
}

/**
 * The dates on the home page, counted from that Thursday: `{{day-7}}` is the
 * day the card goes up ("Thu Dec 24"), `{{date-7}}` its number alone.
 */
export function withHomeWeek(
  html: string,
  now = Temporal.Now.zonedDateTimeISO(DEFAULT_TIMEZONE),
) {
  const thursday = comingThursday(now);
  const today = now.toPlainDate();
  return html.replace(
    /\{\{(day|date)([+-]\d)\}\}/g,
    (_, form: string, days: string) => {
      const date = thursday.add({ days: Number(days) });
      return form === "day" ? dayOfDate(date, today) : String(date.day);
    },
  );
}
