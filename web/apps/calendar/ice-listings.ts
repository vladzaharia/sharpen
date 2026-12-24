import { Temporal } from "@js-temporal/polyfill";
import {
  CALENDAR_ICE_NAMES,
  GOALIE,
  GOING,
  GROUP_NAMES,
  iceRestriction,
  SKATER,
} from "../../../src/copy";
import {
  scheduleRinkGuide,
  scheduleRinkName,
} from "../../../src/core/rink-guides";
import type { IceSession, PlayerIce } from "../../../src/player/views";
import { shortRink } from "../../rinks/short";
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
  const novice = session.kind === "drop-in" && /^novice$/i.test(program);
  const title = sheet
    ? kind
    : novice
      ? "Novice drop-in"
      : program || (skills && group) || kind;
  const restriction = iceRestriction(sheet ? "" : title, group);
  return {
    title,
    /** What kind of ice a class is, where its name does not say it. */
    kind: skills || words(title).includes(words(kind)) ? "" : kind,
    restriction,
    /** Some rinks put the sheet where the name belongs. */
    sheet: sheet ? program : "",
  };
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
  const missing = new Map<string, { name: string; url: string }>();
  let any = false;
  for (const arena of data.arenas) {
    if (filter.region && arena.region !== filter.region) continue;
    if (filter.rinks.length && !filter.rinks.includes(arena.rinkId)) continue;
    for (const source of arena.listings) {
      if (!filter.types.includes(source.kind)) continue;
      for (const span of weeks) {
        const week = source.weeks.find((w) => w.monday === span.monday);
        const lacks = (gap: string) => {
          gaps.add(gap);
          if (gap !== "not published yet")
            missing.set(arena.rinkId, { name: arena.name, url: source.url });
        };
        if (week?.stale) lacks("out of date");
        else if (week?.through && week.through >= span.from) any = true;
        else if ((week && !week.through) || (!week && span.from <= today))
          lacks("unavailable");
        else if (filter.mode !== "mine") lacks("not published yet");
      }
    }
  }
  // A calendar can span beyond the rinks' booking windows. A normal
  // publication horizon needs no warning alongside available sessions.
  if (any) gaps.delete("not published yet");
  if (!gaps.size) return null;
  const subject = any ? "Some rink times" : "Rink times";
  const status = gaps.size === 1 ? [...gaps][0] : "unavailable";
  const [only] = missing.size === 1 ? missing.values() : [];
  return {
    any,
    label: `${subject} ${status}`,
    /** The one rink whose times are missing, while others have theirs. */
    rink:
      any && only
        ? { url: only.url, label: `${only.name} times ${status}` }
        : undefined,
  };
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

export function iceVenue(session: IceSession) {
  const { rinkName, rinkId } = session;
  // Some rinks write the sheet into their own name.
  const surface =
    session.surface ||
    iceLabels(session).sheet ||
    rinkName.match(/\bmain rink$/i)?.[0] ||
    null;
  // Cached listings may still carry the shared calendar's name.
  const rink = scheduleRinkName(rinkId, rinkName, surface);
  return { rink, rinkId, surface };
}

/** The rink and the sheet of a session in the few words of a row. */
export function icePlace(session: IceSession) {
  const { rink, rinkId, surface } = iceVenue(session);
  return shortRink(scheduleRinkGuide(rinkId, surface), rink, surface);
}
