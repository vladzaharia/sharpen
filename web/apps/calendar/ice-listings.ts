import { Temporal } from "@js-temporal/polyfill";
import {
  CALENDAR_ICE_NAMES,
  GOALIE,
  GOING,
  KIND_NAMES,
  SKATER,
} from "../../../src/copy";
import type { IceSession, PlayerIce } from "../../../src/player/views";
import { calendarDay, calendarTime } from "./dates";
import type { CalendarIceFilter, IceKind } from "./model";

export const iceName = (kind: IceKind) =>
  kind === "drop-in" ? CALENDAR_ICE_NAMES[kind] : KIND_NAMES[kind];

export const iceRole = (role: IceSession["as"]) =>
  role === "goalie" ? GOALIE : role === "skater" ? SKATER : GOING;

export function iceCount(session: IceSession) {
  const count = (n: number, noun: string) =>
    `${n} ${noun}${n === 1 ? "" : "s"}`;
  return session.kind === "drop-in"
    ? `${count(session.goingSkaters, "skater")} · ${count(session.goingGoalies, "goalie")}`
    : count(session.goingCount, "player");
}

/** A club day can start the previous evening at the rink. Coverage is
 * published by rink-local Monday, even when a member travels. */
function rinkWeeks(filter: CalendarIceFilter, club: string, rink: string) {
  const start = Temporal.PlainDate.from(filter.from)
    .toZonedDateTime(club)
    .withTimeZone(rink)
    .toPlainDate();
  const last = Temporal.PlainDate.from(filter.to)
    .add({ days: 1 })
    .toZonedDateTime(club)
    .subtract({ seconds: 1 })
    .withTimeZone(rink)
    .toPlainDate();
  const spans = [];
  let first = start;
  while (Temporal.PlainDate.compare(first, last) <= 0) {
    const monday = first.subtract({ days: first.dayOfWeek - 1 });
    const sunday = monday.add({ days: 6 });
    spans.push({
      monday: monday.toString(),
      from: first.toString(),
      to:
        Temporal.PlainDate.compare(sunday, last) < 0
          ? sunday.toString()
          : last.toString(),
    });
    first = sunday.add({ days: 1 });
  }
  return spans;
}

type Gap = {
  rinkId: string;
  name: string;
  url: string;
  kind: IceKind;
  status: string;
};
export function iceCoverage(data: PlayerIce, filter: CalendarIceFilter) {
  if (!data.iceTimeZone || !filter.types.length) return null;
  const weeks = rinkWeeks(filter, data.timeZone, data.iceTimeZone);
  const today = calendarDay(data.now, data.iceTimeZone);
  const gaps: Gap[] = [];
  let any = false;
  for (const arena of data.arenas) {
    if (filter.region && arena.region !== filter.region) continue;
    if (filter.rinks.length && !filter.rinks.includes(arena.rinkId)) continue;
    for (const source of arena.listings) {
      if (!filter.types.includes(source.kind)) continue;
      let status = "";
      let known: string | undefined;
      for (const span of weeks) {
        const week = source.weeks.find((w) => w.monday === span.monday);
        if (week?.through && week.through >= span.from && !week.stale) {
          any = true;
          known = week.through;
          if (week.through >= span.to) continue;
        }
        if (week?.stale) {
          status = "Out of date";
          continue;
        }
        if ((week && !week.through) || (!week && span.from <= today)) {
          status ||= "Unavailable";
          continue;
        }
        if (filter.mode === "mine") continue;
        status ||= known
          ? `Listed through ${Temporal.PlainDate.from(known).toLocaleString("en-US", { month: "short", day: "numeric" })}`
          : "Not published yet";
      }
      if (status)
        gaps.push({
          name: arena.name,
          rinkId: arena.rinkId,
          kind: source.kind,
          status,
          url: source.url,
        });
    }
  }
  const first = gaps[0];
  if (!first) return null;
  const same = gaps.every((gap) => gap.status === first.status);
  const subject = any ? "Some rink times" : "Rink times";
  let label = `${subject} unavailable`;
  if (same && first.status === "Not published yet")
    label = `${subject} not published yet`;
  if (same && first.status === "Out of date") label = `${subject} out of date`;
  if (same && first.status.startsWith("Listed through"))
    label = `Rink times listed through ${first.status.slice("Listed through ".length)}`;
  return { gaps, any, label };
}

export function iceClock(
  session: IceSession,
  timeZone: string,
  deviceZone?: string,
) {
  const { startsAt, endsAt, source } = session;
  const date = Temporal.PlainDate.from(
    calendarDay(startsAt, timeZone),
  ).toLocaleString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
  const { local, visitor } = calendarTime({
    startsAt,
    endsAt,
    timeZone,
    deviceZone,
  });
  const rink =
    source && source.timeZone !== timeZone
      ? calendarTime({
          startsAt,
          endsAt,
          timeZone,
          deviceZone: source.timeZone,
        }).visitor
      : null;
  return { date, local, visitor: visitor === rink ? null : visitor, rink };
}
