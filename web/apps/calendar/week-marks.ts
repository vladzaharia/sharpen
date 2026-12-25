import { Temporal } from "@js-temporal/polyfill";
import { clock, shortDay, weekdayOf } from "../../../src/core/game-clock";
import { deviceKey } from "../../../src/mobile/model";
import { gameLook } from "../player/calendar-look";
import { calendarDay } from "./dates";
import { eventLook } from "./event-sheet";
import { FIRST, hourOf } from "./ice-board";
import type { CalendarItem, DayLook } from "./model";
import type { BoardDay, Mark } from "./week-board";

/** A thing that does not say when it ends takes an hour. */
const HOUR = 3600;

/** The seven days that the board shows from its first one. */
export const boardDays = (first: string) =>
  Array.from({ length: 7 }, (_, days) =>
    Temporal.PlainDate.from(first).add({ days }).toString(),
  );

/** The day that the board starts on for a trip: where it stands, when it shows all of the trip. */
export function tripBoard(
  first: string,
  month: boolean,
  trip: { start: number; end: number },
  zone: string,
) {
  const dayOf = (ms: number) =>
    Temporal.Instant.fromEpochMilliseconds(ms)
      .toZonedDateTimeISO(zone)
      .toPlainDate()
      .toString();
  const start = dayOf(trip.start);
  const days = boardDays(first);
  return !month && days.includes(start) && days.includes(dayOf(trip.end - 1))
    ? first
    : start;
}

/** "Kraken at Mighty Ducks, Fri 11, 8:30 PM" */
export function markLabel(name: string, startsAt: number, timeZone: string) {
  return [
    name,
    shortDay(startsAt, timeZone),
    clock(startsAt, timeZone, "context"),
  ].join(", ");
}

export const boardDay = (
  day: string,
  today: string,
  marks: Mark[],
): BoardDay => ({
  day,
  weekday: weekdayOf(day),
  date: Number(day.slice(8)),
  today: day === today,
  marks,
});

/** The id that the phone's plan of a row has: two rows may start together. */
export function planId({
  key,
  kind,
  rinkId,
}: Pick<CalendarItem, "key" | "kind" | "rinkId">) {
  const own = key.slice(key.indexOf("-") + 1);
  if (kind === "event") return `event-${deviceKey(own)}`;
  if (kind === "drop-in" || kind === "stick-puck")
    return `ice-${deviceKey(rinkId, own)}`;
  // The pairs of a session are one drop-off.
  if (kind === "sharpening")
    return `cut-${deviceKey(own.slice(0, own.lastIndexOf("-")))}`;
  return key;
}

/** What a plate is drawn from. */
export type Plan = Pick<
  CalendarItem,
  "key" | "startsAt" | "endsAt" | "timeZone"
> & { look: Pick<DayLook, "name" | "sign" | "paint"> };

/** A game as the Calendar plates it. */
export const gamePlan = (
  game: Parameters<typeof gameLook>[0],
  now: number,
): Plan => ({
  key: `game-${game.id}`,
  startsAt: game.startsAt,
  timeZone: game.timeZone,
  endsAt:
    game.state === "scheduled" || game.state === "started"
      ? game.endsAt
      : undefined,
  look: gameLook(game, now),
});

/** A team event as the Calendar plates it. */
export const eventPlan = (
  event: Parameters<typeof eventLook>[0] & {
    id: string;
    timeZone?: string;
  },
  now: number,
): Plan => ({
  key: `event-${event.id}`,
  startsAt: event.startsAt,
  timeZone: event.timeZone,
  endsAt: event.cancelled ? undefined : event.endsAt,
  look: eventLook(event, now),
});

const over = ({ startsAt, endsAt }: Plan, now: number) =>
  (endsAt ?? startsAt + HOUR) <= now;

/** Whether a plan stands on a day of the week that begins on `first`. Last night's, still on, is
 * on the first row. */
export function onDay(plan: Plan, day: string, first: string, zone: string) {
  const own = calendarDay(plan.startsAt, plan.timeZone ?? zone);
  return own === day || (day === first && own < day);
}

/** The week above a list: seven days from today, or from the next thing when those are free.
 * With nothing ahead there is none. */
export function weekAhead(plans: Plan[], now: number, zone: string) {
  const today = calendarDay(now, zone);
  const dayOf = (plan: Plan) =>
    calendarDay(plan.startsAt, plan.timeZone ?? zone);
  const held = plans.filter((plan) => dayOf(plan) >= today || !over(plan, now));
  const ahead = held.filter((plan) => !over(plan, now));
  if (!ahead.length) return null;
  const week = boardDays(today);
  const first = held.some((plan) => dayOf(plan) <= (week[6] as string))
    ? today
    : (ahead.map(dayOf).sort()[0] as string);
  const days = boardDays(first).map((day) =>
    boardDay(
      day,
      today,
      held
        .filter((plan) => onDay(plan, day, first, zone))
        .map((plan) => planMark(plan, day, zone)),
    ),
  );
  return { first, days };
}

/** A plan as a plate, between the way there and back where the phone knows them. */
export function planMark(
  item: Plan,
  day: string,
  timeZone: string,
  trip?: { leave?: number; back?: number },
): Mark {
  // Where the plan is, as its row says it.
  const zone = item.timeZone ?? timeZone;
  const hour = (seconds: number) => hourOf(day, seconds * 1000, zone);
  // What began the night before and is still on stands from the row's start.
  const began = hour(item.startsAt);
  const start = began < 0 ? FIRST : began;
  const end = Math.max(start + 0.25, hour(item.endsAt ?? item.startsAt + HOUR));
  return {
    key: item.key,
    label: markLabel(item.look.name, item.startsAt, zone),
    sign: item.look.sign,
    from: Math.min(start, trip?.leave ? hour(trip.leave / 1000) : start),
    to: Math.max(end, trip?.back ? hour(trip.back / 1000) : end),
    plate: { paint: item.look.paint, start, end },
  };
}
