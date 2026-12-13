import { Temporal } from "@js-temporal/polyfill";
import type { TeamEvent } from "../../../src/team/events";
import type { CalendarRange } from "../calendar/model";

export type EventRange = Pick<CalendarRange, "from" | "to" | "day">;
export type EventWindow = { from: number; to: number };

/** Calendar dates are inclusive. The bench reads [from, to) in epoch seconds. */
export function eventWindow(
  range: Pick<EventRange, "from" | "to">,
  zone: string,
): EventWindow {
  const midnight = (date: Temporal.PlainDate) =>
    date.toZonedDateTime(zone).epochMilliseconds / 1000;
  return {
    from: midnight(Temporal.PlainDate.from(range.from)),
    to: midnight(Temporal.PlainDate.from(range.to).add({ days: 1 })),
  };
}

export const overlaps = (event: TeamEvent, range: EventWindow) =>
  event.endsAt > range.from && event.startsAt < range.to;

/** A save can move a gathering out of one cached month and into another. */
export function saveInWindow(
  events: TeamEvent[],
  event: TeamEvent,
  range: EventWindow,
) {
  const current = events.find((item) => item.id === event.id);
  if (current && current.version > event.version) return events;
  if (!overlaps(event, range))
    return !current ? events : events.filter((item) => item.id !== event.id);
  return [...events.filter((item) => item.id !== event.id), event].sort(
    (a, b) => a.startsAt - b.startsAt || (a.id < b.id ? -1 : 1),
  );
}
