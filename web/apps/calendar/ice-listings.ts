import { Temporal } from "@js-temporal/polyfill";
import {
  CALENDAR_ICE_NAMES,
  GOALIE,
  GOING,
  GROUP_NAMES,
  SKATER,
} from "../../../src/copy";
import type { IceSession, PlayerIce } from "../../../src/player/views";
import { calendarDay, calendarTime } from "./dates";
import type { CalendarIceFilter, IceKind } from "./model";

export const iceName = (kind: IceKind) => CALENDAR_ICE_NAMES[kind];

const words = (text: string) => text.toLowerCase().replace(/\W/g, "");

/** An advertised class can use drop-in availability. Keep the rink's name
 * and restrictions without turning the booking category into its title. */
export function iceLabels(
  session: Pick<IceSession, "kind" | "name" | "group" | "surface">,
) {
  const kind = iceName(session.kind);
  const name = session.name?.trim() ?? "";
  const group = session.group?.trim() ?? "";
  const program =
    name &&
    words(name) !== words(session.surface ?? "") &&
    words(name) !== words(kind)
      ? name
      : "";
  const skills = group === GROUP_NAMES.skills;
  const sheet = /^(?:rink|sheet|pad|ice)\s*[a-z0-9]$/i.test(program);
  const title = sheet ? kind : program || (skills && group) || kind;
  // Age brackets are a filter. The rink may advertise a different age.
  const restriction =
    group === GROUP_NAMES["45-plus"] && !sheet && /\d/.test(program)
      ? ""
      : group;
  const subtitle = [sheet ? program : "", restriction]
    .filter((label) => label && !words(title).includes(words(label)))
    .join(" · ");
  const row =
    title === kind || skills || words(title).includes(words(kind))
      ? title
      : `${kind} · ${title}`;
  return { title, subtitle, row: [row, subtitle].filter(Boolean).join(" · ") };
}

export const canPickIce = (session: IceSession) =>
  session.canGo && (session.kind !== "drop-in" || session.goingAs.length > 0);

/** Calendar and Find ice must link to the same listing for the session. */
export function rinkListings(data: PlayerIce) {
  const sources = new Map(
    data.arenas.map((arena) => [arena.rinkId, arena.listings]),
  );
  return (session: IceSession) => {
    const url = sources
      .get(session.rinkId)
      ?.find((listing) => listing.kind === session.kind)?.url;
    const source =
      data.areaName && data.iceTimeZone && url
        ? { areaName: data.areaName, timeZone: data.iceTimeZone, url }
        : undefined;
    return { ...session, source };
  };
}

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
    });
    first = sunday.add({ days: 1 });
  }
  return spans;
}

export function iceCoverage(data: PlayerIce, filter: CalendarIceFilter) {
  if (!data.iceTimeZone || !filter.types.length) return null;
  const weeks = rinkWeeks(filter, data.timeZone, data.iceTimeZone);
  const today = calendarDay(data.now, data.iceTimeZone);
  const gaps = new Set<string>();
  let any = false;
  for (const arena of data.arenas) {
    if (filter.region && arena.region !== filter.region) continue;
    if (filter.rinks.length && !filter.rinks.includes(arena.rinkId)) continue;
    for (const source of arena.listings) {
      if (!filter.types.includes(source.kind)) continue;
      for (const span of weeks) {
        const week = source.weeks.find((w) => w.monday === span.monday);
        if (week?.stale) gaps.add("out of date");
        else if (week?.through && week.through >= span.from) any = true;
        else if ((week && !week.through) || (!week && span.from <= today))
          gaps.add("unavailable");
        else if (filter.mode !== "mine") gaps.add("not published yet");
      }
    }
  }
  // A calendar can span beyond the rinks' booking windows. A normal
  // publication horizon needs no warning alongside available sessions.
  if (any) gaps.delete("not published yet");
  if (!gaps.size) return null;
  const subject = any ? "Some rink times" : "Rink times";
  const status = gaps.size === 1 ? [...gaps][0] : "unavailable";
  return { any, label: `${subject} ${status}` };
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
