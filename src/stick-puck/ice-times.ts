import { Temporal } from "@js-temporal/polyfill";
import { ICE_ARENA_CHOICE, ICE_DATE_RANGE, ICE_KIND_CHOICE } from "../copy";
import type { Core } from "../core/module";
import { moduleOn, modulesOf } from "../core/module-registry";
import { rinkGuide } from "../core/rink-guides";
import { InputError } from "../errors";
import {
  type ArenaWeek,
  compareSessions,
  horizonOf,
  type IceTimeState,
  listedSessions,
  loaded,
  pickState,
} from "./arena-week";
import { followedRinks, PACKS, rinkSource } from "./packs/index";
import { goaliesFor, goingFor, spSnapshot } from "./posts";
import { groupOn, kindChannel, sharedChannel, spSettings } from "./settings";
import {
  addDays,
  dayStart,
  FEED_HORIZON_DAYS,
  localDate,
  mondayOf,
  oldestIceWeek,
} from "./time";
import {
  type DateRange,
  type PackId,
  SESSION_KINDS,
  type SessionGroup,
  type SessionKind,
  type SessionPosting,
  type Spots,
  sessionKey,
} from "./types";

type InstantRange = { start: number; end: number }; // epoch seconds, [start, end)
export type IceTimesQuery = (DateRange | InstantRange) & {
  kinds?: SessionKind[]; // default both
  rinkIds?: string[]; // default every rink of the area; unknown ids ignored
  mine?: boolean; // only the sessions the member picked; arenas with none are omitted
  userId: string;
};
export type IceTimesSession = {
  key: string; // sessionKey; the value setPicks takes
  kind: SessionKind;
  rinkId: string;
  monday: string; // the week's Monday, for setPicks
  startsAt: number; // epoch s
  endsAt: number;
  surface: string | null;
  lockerRooms?: string;
  posting?: SessionPosting;
  name: string | null;
  group: SessionGroup | null; // only groups the server posts appear
  spots: Spots | null; // skaters for a drop-in
  goalies: Spots | null;
  going: string[]; // everyone going, skaters and goalies, user ids in join order
  goingGoalies: string[]; // the subset of going who are in goal
  mine: boolean;
  as: "skater" | "goalie" | null; // the member's own role on a drop-in pick
  state: IceTimeState;
};
/** Coverage belongs to one source week. A stale drop-in must not mask
 * a published Stick and Puck session or a different week's listing. */
export type IceListing = {
  kind: SessionKind;
  url: string;
  weeks: { monday: string; through: string | null; stale: boolean }[];
};
export type IceTimesArena = {
  listings: IceListing[];
  rinkId: string;
  name: string;
  /** The rink's region id in its pack; absent when it has none. */
  region?: string;
  urls: Partial<Record<SessionKind, string>>; // Only the kinds listed here
  /** Pack-local date through which the schedule is known: the minimum over the returned kinds; null when any of them never loaded in a stored week. */
  knownThrough: string | null;
  stale: boolean; // any in-range stored week of a returned kind is stale; that week's sessions are omitted, those of fresh weeks are still returned
  sessions: IceTimesSession[]; // startsAt, endsAt, surface order; deduped by key, first wins (as the picker)
};
export type IceTimes = {
  area: PackId | null;
  timeZone: string | null;
  /** The pack's regions in pack order, limited to those with an arena in `arenas`. */
  regions: { id: string; name: string }[];
  arenas: IceTimesArena[];
};

const date = (value: unknown) => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    throw new InputError(ICE_DATE_RANGE);
  try {
    return Temporal.PlainDate.from(value, { overflow: "reject" }).toString();
  } catch {
    throw new InputError(ICE_DATE_RANGE);
  }
};

/** Longest range, in weeks (Mondays). */
const MOST_WEEKS = 8;
function packWeeks(range: DateRange) {
  const from = date(range.from);
  const to = date(range.to);
  const first = mondayOf(from);
  const last = mondayOf(to);
  if (
    from > to ||
    Temporal.PlainDate.from(first).until(last, { largestUnit: "days" }).days >=
      MOST_WEEKS * 7
  )
    throw new InputError(ICE_DATE_RANGE);
  return { first, last };
}
/** The sessions of the posted kinds in a date range, from the stored weeks, as the Discord messages and picker show them. Reads only; nothing while the module is off. */
export function iceTimes(
  core: Core,
  query: IceTimesQuery,
  now: number,
): IceTimes {
  const weeks = "from" in query ? packWeeks(query) : null;
  const { kinds: askedKinds, rinkIds: wanted } = query;
  const isStrings = (x: unknown): x is string[] =>
    Array.isArray(x) && x.every((v) => typeof v === "string");
  if (wanted !== undefined && !isStrings(wanted))
    throw new InputError(ICE_ARENA_CHOICE);
  if (
    askedKinds !== undefined &&
    !(
      isStrings(askedKinds) &&
      askedKinds.every((k) => SESSION_KINDS.includes(k as SessionKind))
    )
  )
    throw new InputError(ICE_KIND_CHOICE);
  const asked = askedKinds ?? SESSION_KINDS;
  const settings = spSettings(core.storage.sql);
  const area = settings.area;
  const pack = area ? PACKS[area] : undefined;
  if (!area || !pack || !moduleOn(modulesOf(core.storage), "stick-puck"))
    return { area: null, timeZone: null, regions: [], arenas: [] };
  const zone = pack.timeZone;
  const { start, end } =
    "start" in query
      ? query
      : {
          start: dayStart(query.from, zone),
          end: dayStart(addDays(query.to, 1), zone),
        };
  // Stored weeks are rink-local. A bounded calendar range can touch another
  // rink week without adding any days to the range the player selected.
  const { first, last } = weeks ?? {
    first: mondayOf(localDate(start, zone)),
    last: mondayOf(localDate(end - 1, zone)),
  };
  const kinds = SESSION_KINDS.filter(
    (kind) => asked.includes(kind) && kindChannel(core, kind),
  );
  const titled = sharedChannel(core);
  const today = localDate(Math.floor(now / 1000), zone);
  const current = mondayOf(today);
  // One read of the stored weeks in range; the snapshot of each is parsed once.
  const stored = core.storage.sql
    .exec<{ week_start: string }>(
      "SELECT week_start FROM sp_weeks WHERE pack_id = ? AND week_start BETWEEN MAX(?, ?) AND ? ORDER BY week_start",
      area,
      first,
      oldestIceWeek(current),
      last,
    )
    .toArray()
    .flatMap((row) => {
      const snapshot = spSnapshot(core, area, row.week_start);
      return snapshot ? [{ monday: row.week_start, snapshot }] : [];
    });
  // A calendar can open before Monday's pruning tick. Never join last
  // week's attendance to the retained public schedule.
  const active = stored.filter(({ monday }) => monday >= current);
  const arenas = followedRinks(pack, settings)
    .filter(
      (rink) =>
        (!wanted || wanted.includes(rink.id)) &&
        kinds.some((kind) => rinkSource(rink, kind)),
    )
    .map((rink): IceTimesArena => {
      const sessions: IceTimesSession[] = [];
      const listings: IceListing[] = [];
      const known: (string | null)[] = [];
      let stale = false;
      const picks = new Map(
        active.map(({ monday }) => [
          monday,
          goingFor(core.storage.sql, area, monday, rink.id),
        ]),
      );
      const inGoal = new Map(
        active.map(({ monday }) => [
          monday,
          goaliesFor(core.storage.sql, area, monday, rink.id),
        ]),
      );
      for (const kind of kinds) {
        if (!rinkSource(rink, kind)) continue;
        const weeks: IceListing["weeks"] = [];
        const url =
          kind === "drop-in" ? (rink.dropInUrl ?? rink.url) : rink.url;
        listings.push({ kind, url, weeks });
        let through: string | null = null;
        for (const { monday, snapshot } of stored) {
          const week: ArenaWeek = {
            pack,
            rink,
            kind,
            titled,
            monday,
            today,
            now,
            sessions: snapshot.sessions.filter(
              (s) =>
                s.rinkId === rink.id &&
                s.kind === kind &&
                groupOn(settings, kind, s.group, s.name),
            ),
            status: snapshot.rinks.find(
              (r) => r.id === rink.id && r.kind === kind,
            ) ?? { id: rink.id, fetchedAt: null, stale: false },
            going: picks.get(monday) ?? new Map(),
            goalies: inGoal.get(monday) ?? new Map(),
          };
          if (week.status.stale) stale = true;
          if (!loaded(week)) {
            weeks.push({ monday, through: null, stale: week.status.stale });
            continue;
          }
          const reach = addDays(
            localDate(Math.floor((week.status.fetchedAt ?? 0) / 1000), zone),
            FEED_HORIZON_DAYS,
          );
          // The listed day caps the read only where the arena message names it.
          const horizon = horizonOf(week.status, monday, today);
          const listed =
            horizon.state === "listed"
              ? reach
              : (week.status.listedTo ?? reach);
          through = [reach, addDays(monday, 6), listed].sort()[0] ?? reach;
          weeks.push({ monday, through, stale: false });
          const seen = new Set<string>();
          const ordered = listedSessions(week, horizon).sort(compareSessions);
          for (const s of ordered) {
            const key = sessionKey(s);
            if (seen.has(key) || s.startsAt < start || s.startsAt >= end)
              continue;
            seen.add(key);
            const going = week.going.get(key) ?? [];
            const goalies = week.goalies.get(key) ?? [];
            const mine = going.includes(query.userId);
            const state = pickState(s, now);
            sessions.push({
              key,
              kind,
              rinkId: rink.id,
              monday,
              startsAt: s.startsAt,
              endsAt: s.endsAt,
              surface: s.surface ?? null,
              ...(s.lockerRooms && { lockerRooms: s.lockerRooms }),
              ...(s.posting && { posting: s.posting }),
              name: s.name ?? null,
              group: s.group ?? null,
              spots: state === "started" ? null : (s.spots ?? null),
              goalies: state === "started" ? null : (s.goalies ?? null),
              going,
              goingGoalies: goalies,
              mine,
              as:
                !mine || kind !== "drop-in"
                  ? null
                  : goalies.includes(query.userId)
                    ? "goalie"
                    : "skater",
              state,
            });
          }
        }
        known.push(through);
      }
      sessions.sort(compareSessions);
      return {
        rinkId: rink.id,
        // One selection covers both Everett venues, even on a one-sheet day.
        name:
          rink.id === "everett"
            ? `${rink.name} / ${rinkGuide("angel").name}`
            : rink.name,
        ...(rink.region ? { region: rink.region } : {}),
        urls: Object.fromEntries(listings.map(({ kind, url }) => [kind, url])),
        listings,
        knownThrough:
          known.length && known.every((d) => d !== null)
            ? ((known as string[]).sort()[0] ?? null)
            : null,
        stale,
        sessions,
      };
    });
  const shown = query.mine
    ? arenas
        .map((a) => ({ ...a, sessions: a.sessions.filter((s) => s.mine) }))
        .filter((a) => a.sessions.length)
    : arenas;
  const present = new Set(shown.map((a) => a.region));
  return {
    area,
    timeZone: zone,
    regions: (pack.regions ?? [])
      .filter((r) => present.has(r.id))
      .map((r) => ({ id: r.id, name: r.name })),
    arenas: shown,
  };
}
