import { Temporal } from "@js-temporal/polyfill";
import type { Core } from "../core/module";
import { InputError } from "../errors";
import { arenaOptions } from "./going";
import { PACKS, rinkSource } from "./packs";
import { arenaWeekOf, spSnapshot } from "./posts";
import { loaded } from "./render";
import { kindChannel, spSettings } from "./settings";
import { addDays, FEED_HORIZON_DAYS, localDate, mondayOf } from "./time";
import {
  type PackId,
  SESSION_KINDS,
  type SessionGroup,
  type SessionKind,
  type Spots,
  sessionKey,
} from "./types";

export type IceTimesQuery = {
  from: string; // pack-local ISO dates, inclusive; from <= to
  to: string;
  kinds?: SessionKind[]; // default both
  rinkIds?: string[]; // default every rink of the area; unknown ids ignored
  userId: string;
};
/** What a member may do now, from `arenaOptions`, the Discord picker's function:
 *  "open" pickable; "full" no skater (or Stick and Puck) spots left but still pickable, because I'm going is not registration; "started" not pickable. */
export type IceTimeState = "open" | "started" | "full";
export type IceTimesSession = {
  key: string; // sessionKey; the value setPicks takes
  kind: SessionKind;
  rinkId: string;
  monday: string; // the week's Monday, for setPicks
  startsAt: number; // epoch s
  endsAt: number;
  surface: string | null;
  name: string | null;
  group: SessionGroup | null; // only groups the server posts appear
  spots: Spots | null; // skaters for a drop-in
  goalies: Spots | null;
  going: string[]; // user ids in join order
  mine: boolean;
  state: IceTimeState;
};
export type IceTimesArena = {
  rinkId: string;
  name: string;
  urls: Record<SessionKind, string>; // Arena site per kind
  /** Pack-local date through which the schedule is known: the minimum over the returned kinds; null when any of them never loaded in a stored week. */
  knownThrough: string | null;
  stale: boolean; // a returned kind's last load is over 24 h old; its sessions are omitted
  sessions: IceTimesSession[]; // startsAt, endsAt, surface order; deduped by key, first wins (as the picker)
};
export type IceTimes = {
  area: PackId | null;
  timeZone: string | null;
  arenas: IceTimesArena[];
};

const DATE_RANGE = "Choose a date range.";
const date = (value: unknown) => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    throw new InputError(DATE_RANGE);
  try {
    return Temporal.PlainDate.from(value, { overflow: "reject" }).toString();
  } catch {
    throw new InputError(DATE_RANGE);
  }
};

/** The sessions of the posted kinds in a date range, from the stored weeks, as the Discord messages and picker show them. Reads only. */
export function iceTimes(
  core: Core,
  query: IceTimesQuery,
  now: number,
): IceTimes {
  const from = date(query.from);
  const to = date(query.to);
  if (from > to) throw new InputError(DATE_RANGE);
  const asked = query.kinds ?? SESSION_KINDS;
  if (!asked.every((kind) => SESSION_KINDS.includes(kind)))
    throw new InputError("Choose Stick and Puck or Drop in.");
  const area = spSettings(core.storage.sql).area;
  const pack = area ? PACKS[area] : undefined;
  if (!area || !pack) return { area: null, timeZone: null, arenas: [] };
  const zone = pack.timeZone;
  const kinds = SESSION_KINDS.filter(
    (kind) => asked.includes(kind) && kindChannel(core, kind),
  );
  const mondays: string[] = [];
  for (
    let monday = mondayOf(from);
    monday <= mondayOf(to);
    monday = addDays(monday, 7)
  )
    mondays.push(monday);
  const wanted = query.rinkIds;
  const arenas = pack.rinks
    .filter((rink) => !wanted || wanted.includes(rink.id))
    .map((rink): IceTimesArena => {
      const sessions: IceTimesSession[] = [];
      const known: (string | null)[] = [];
      let stale = false;
      for (const kind of kinds) {
        if (!rinkSource(rink, kind)) continue;
        let through: string | null = null;
        for (const monday of mondays) {
          if (!spSnapshot(core, area, monday)) continue;
          const week = arenaWeekOf(core, area, monday, rink.id, now, kind);
          if (!week) continue;
          if (week.status.stale) stale = true;
          if (!loaded(week)) continue;
          const reach = addDays(
            localDate(Math.floor((week.status.fetchedAt ?? 0) / 1000), zone),
            FEED_HORIZON_DAYS,
          );
          const end = addDays(monday, 6);
          through = [reach, end].sort()[0] ?? end;
          const open = new Set(arenaOptions(week, now).map((o) => o.key));
          const seen = new Set<string>();
          const ordered = week.sessions.toSorted(
            (a, b) =>
              a.startsAt - b.startsAt ||
              a.endsAt - b.endsAt ||
              (a.surface ?? "").localeCompare(b.surface ?? ""),
          );
          for (const s of ordered) {
            const key = sessionKey(s);
            const day = localDate(s.startsAt, zone);
            if (seen.has(key) || day < from || day > to) continue;
            seen.add(key);
            const going = week.going.get(key) ?? [];
            sessions.push({
              key,
              kind,
              rinkId: rink.id,
              monday,
              startsAt: s.startsAt,
              endsAt: s.endsAt,
              surface: s.surface ?? null,
              name: s.name ?? null,
              group: s.group ?? null,
              spots: s.spots ?? null,
              goalies: s.goalies ?? null,
              going,
              mine: going.includes(query.userId),
              state: !open.has(key)
                ? "started"
                : s.spots?.left === 0
                  ? "full"
                  : "open",
            });
          }
        }
        known.push(through);
      }
      sessions.sort(
        (a, b) =>
          a.startsAt - b.startsAt ||
          a.endsAt - b.endsAt ||
          (a.surface ?? "").localeCompare(b.surface ?? ""),
      );
      return {
        rinkId: rink.id,
        name: rink.name,
        urls: {
          "stick-puck": rink.url,
          "drop-in": rink.dropInUrl ?? rink.url,
        },
        knownThrough:
          known.length && known.every((d) => d !== null)
            ? ((known as string[]).sort()[0] ?? null)
            : null,
        stale,
        sessions,
      };
    });
  return { area, timeZone: zone, arenas };
}
