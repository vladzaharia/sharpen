import type { Core } from "../core/module";
import { moduleOn, modulesOf } from "../core/module-registry";
import { halted } from "../core/platform";
import { RINK_GUIDES, scheduleRinkGuide } from "../core/rink-guides";
import { sha256Hex } from "../sha256";
import { nameKey } from "./groups";
import { type IceTimesSession, iceTimes } from "./ice-times";
import { PACKS, rinkSource } from "./packs/index";
import { spSnapshot } from "./posts";
import { localDate, weekBounds } from "./time";
import {
  type Rink,
  type Session,
  type SessionKind,
  sessionKey,
  type WeekSnapshot,
} from "./types";

export type IceEvent = {
  id: string;
  // Current calendar navigation only. Never part of a recording's identity.
  calendarKey?: string;
  kind: SessionKind;
  venue: string;
  surface: string;
  startsAt: number;
  endsAt: number;
  going: boolean;
};

const TTL = 14 * 86400;
const LONGEST = 180 * 60;
const LIMIT = 512;

type Listing = Pick<IceEvent, "kind" | "surface" | "startsAt" | "endsAt"> & {
  rinkId: string;
  group?: string;
  named?: string;
};
type Candidate = { listing: Listing; event: IceEvent; eligible: boolean };

// Unknown labels pass through the regular schedule. Never pass one on to
// recordings, or guess a missing sheet from the other sessions that day.
function sheet(rink: Rink, raw?: string) {
  const label = raw?.trim();
  const surfaces = Object.entries(rink.surfaces ?? {});
  if (surfaces.length) {
    const matches = new Set(
      surfaces
        .filter(([source, display]) =>
          label ? source === label || display === label : !display,
        )
        .map(([source, display]) => display || source),
    );
    return matches.size === 1 ? [...matches][0] : undefined;
  }
  const guide = scheduleRinkGuide(rink.id);
  if (guide?.name !== rink.name) return;
  if (label) return guide.sheets.find((s) => s === label);
  // A shared entrance address can also list another venue's ice.
  if (
    guide.sheets.length === 1 &&
    !RINK_GUIDES.some(
      (other) => other !== guide && other.address === guide.address,
    )
  )
    return guide.sheets[0];
}

// Posting may keep an older schedule visible after a source shortens its
// horizon. A recording needs a single successful status covering that date.
function listed(snapshot: WeekSnapshot, session: Session, zone: string) {
  const rows = snapshot.rinks.filter(
    (r) => r.id === session.rinkId && r.kind === session.kind,
  );
  const status = rows[0];
  return (
    rows.length === 1 &&
    status?.stale === false &&
    Number.isSafeInteger(status.fetchedAt) &&
    (status.fetchedAt ?? 0) > 0 &&
    (status.listedTo === undefined ||
      localDate(session.startsAt, zone) <= status.listedTo)
  );
}

function recent(core: Core, userId: string, now: number) {
  const { storage } = core;
  if (
    !Number.isSafeInteger(now) ||
    halted(storage.kv) ||
    storage.kv.get("module-broken:stick-puck") !== undefined ||
    !moduleOn(modulesOf(storage), "stick-puck")
  )
    return [];
  // Use the calendar's retained public listings directly. Its current access
  // checks and corrections apply even after the prior week's picks expire.
  const start = now - TTL - LONGEST;
  const { area, arenas } = iceTimes(
    core,
    { userId, start, end: now },
    now * 1000,
  );
  if (!area || !arenas.length) return [];
  const pack = PACKS[area];
  const weeks = new Set(
    arenas.flatMap((a) =>
      a.listings.flatMap((l) => l.weeks.map((w) => w.monday)),
    ),
  );
  const bounds = new Map<string, ReturnType<typeof weekBounds>>();
  function valid(
    monday: string,
    { startsAt, endsAt }: Pick<Listing, "startsAt" | "endsAt">,
  ) {
    const range = bounds.get(monday) ?? weekBounds(monday, pack.timeZone);
    bounds.set(monday, range);
    return (
      Number.isSafeInteger(startsAt) &&
      Number.isSafeInteger(endsAt) &&
      startsAt >= range.start &&
      startsAt < range.end &&
      startsAt < now &&
      endsAt > now - TTL &&
      endsAt > startsAt
    );
  }

  const unique = new Map<string, Candidate>();
  function offer(
    listing: Listing,
    venue: string,
    going: boolean,
    eligible: boolean,
    calendarKey?: string,
  ) {
    const { rinkId, kind, surface, startsAt, endsAt, group, named } = listing;
    const key = JSON.stringify([
      area,
      rinkId,
      kind,
      venue,
      surface,
      startsAt,
      endsAt,
      group,
      named,
    ]);
    const previous = unique.get(key);
    if (previous) {
      previous.event.going ||= going;
      previous.eligible &&= eligible;
      // Two raw sheet aliases can describe one recording but separate picks.
      if (previous.event.calendarKey !== calendarKey)
        delete previous.event.calendarKey;
      return;
    }
    const id = sha256Hex(new TextEncoder().encode(key)).slice(0, 32);
    unique.set(key, {
      listing,
      eligible,
      event: {
        id,
        kind,
        venue,
        surface,
        startsAt,
        endsAt,
        going,
        ...(calendarKey && { calendarKey }),
      },
    });
  }

  // iceTimes supplies the current visibility and the caller's pick. Inspect
  // the underlying rows too: the picker key omits duration and takes the first
  // duplicate. Conflicting end times must not authorize either recording.
  const visible = new Map<string, IceTimesSession>();
  const ambiguous = new Set<string>();
  for (const arena of arenas)
    for (const pick of arena.sessions) {
      if (visible.has(pick.key)) ambiguous.add(pick.key);
      visible.set(pick.key, pick);
    }
  const followed = new Set(arenas.map((a) => a.rinkId));
  for (const monday of weeks) {
    const snapshot = spSnapshot(core, area, monday);
    if (!snapshot || snapshot.from !== monday) continue;
    for (const session of snapshot.sessions) {
      const { rinkId, kind, startsAt, endsAt, group } = session;
      if (!followed.has(rinkId) || !valid(monday, session)) continue;
      const rink = pack.rinks.find((r) => r.id === rinkId);
      if (!rink || !rinkSource(rink, kind)) continue;
      const surface = sheet(rink, session.surface);
      if (!surface) continue;
      const pick = visible.get(sessionKey(session));
      const listing: Listing = {
        rinkId,
        kind,
        surface,
        startsAt,
        endsAt,
        ...(group && { group }),
        ...(group === "named" && { named: nameKey(session.name ?? "") }),
      };
      offer(
        listing,
        rink.name,
        pick?.mine ?? false,
        pick?.monday === monday &&
          pick.kind === kind &&
          pick.endsAt === endsAt &&
          pick.group === (group ?? null) &&
          listed(snapshot, session, pack.timeZone),
        pick && !ambiguous.has(pick.key) ? pick.key : undefined,
      );
    }
  }

  // A different listing for the same ice, including one still running,
  // vetoes both. Touching end and start times do not overlap.
  const rows = [...unique.values()].sort(
    (a, b) => a.event.startsAt - b.event.startsAt,
  );
  const last = new Map<string, Candidate>();
  for (const row of rows) {
    const key = JSON.stringify([row.listing.rinkId, row.event.surface]);
    const prev = last.get(key);
    if (prev && prev.event.endsAt > row.event.startsAt) {
      prev.eligible = row.eligible = false;
      if (prev.event.endsAt >= row.event.endsAt) continue;
    }
    last.set(key, row);
  }
  return rows
    .filter(
      ({ eligible, event }) =>
        eligible &&
        event.endsAt <= now &&
        event.endsAt - event.startsAt <= LONGEST,
    )
    .sort(
      (a, b) =>
        b.event.endsAt - a.event.endsAt ||
        b.event.startsAt - a.event.startsAt ||
        a.event.id.localeCompare(b.event.id),
    );
}

/** Workshop only. A Going pick is a private sorting hint, never an access check. */
export function iceEvents(core: Core, userId: string, now: number): IceEvent[] {
  try {
    return recent(core, userId, now)
      .slice(0, LIMIT)
      .map((row) => row.event);
  } catch {
    // A damaged Ice times module must not take down team film.
    return [];
  }
}
