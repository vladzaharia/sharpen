import type { Core } from "../core/module";
import { moduleOn, modulesOf } from "../core/module-registry";
import { RINK_GUIDES, scheduleRinkGuide } from "../core/rink-guides";
import { sha256Hex } from "../sha256";
import { nameKey } from "./groups";
import { iceTimes } from "./ice-times";
import { PACKS, rinkSource } from "./packs/index";
import { spSnapshot } from "./posts";
import { groupOn, spSettings } from "./settings";
import { localDate, mondayOf, weekBounds } from "./time";
import {
  type PackId,
  type Rink,
  type Session,
  type SessionKind,
  sessionKey,
  type WeekSnapshot,
} from "./types";

export type IceEvent = {
  id: string;
  kind: SessionKind;
  venue: string;
  surface: string;
  startsAt: number;
  endsAt: number;
  going: boolean;
};

const HISTORY = "sp-film-calendar";
const TTL = 14 * 86400;
const LONGEST = 180 * 60;
const LIMIT = 512;

// Only public schedule fields survive the week. No source references, picks or roles.
type Listing = Pick<IceEvent, "kind" | "surface" | "startsAt" | "endsAt"> & {
  area: PackId;
  monday: string;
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

function recent(core: Core, userId: string, now: number, past: Listing[]) {
  const { storage } = core;
  if (
    !Number.isSafeInteger(now) ||
    storage.kv.get("suspended") !== undefined ||
    storage.kv.get("module-broken:stick-puck") !== undefined ||
    !moduleOn(modulesOf(storage), "stick-puck")
  )
    return [];
  const start = now - TTL - LONGEST;
  const { area, arenas } = iceTimes(
    core,
    { userId, start, end: now },
    now * 1000,
  );
  if (!area || !arenas.length) return [];
  const pack = PACKS[area];
  const settings = spSettings(storage.sql);
  const weeks = new Set(
    arenas.flatMap((a) =>
      a.listings.flatMap((l) => l.weeks.map((w) => w.monday)),
    ),
  );
  const current = mondayOf(localDate(now, pack.timeZone));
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
      return;
    }
    const id = sha256Hex(new TextEncoder().encode(key)).slice(0, 32);
    unique.set(key, {
      listing,
      eligible,
      event: { id, kind, venue, surface, startsAt, endsAt, going },
    });
  }

  for (const listing of past) {
    // A replacement, even an empty or stale week, supersedes the whole copy.
    if (
      listing.area !== area ||
      weeks.has(listing.monday) ||
      listing.monday >= current ||
      !valid(listing.monday, listing)
    )
      continue;
    const arena = arenas.find((a) => a.rinkId === listing.rinkId);
    const rink = pack.rinks.find((r) => r.id === listing.rinkId);
    if (
      !arena ||
      !rink ||
      !listing.surface ||
      sheet(rink, listing.surface) !== listing.surface
    )
      continue;
    if (
      !arena.listings.some((l) => l.kind === listing.kind) ||
      !groupOn(settings, listing.kind, listing.group, listing.named)
    )
      continue;
    offer(listing, arena.name, false, true);
  }

  // iceTimes supplies the current visibility and the caller's pick. Inspect
  // the underlying rows too: the picker key omits duration and takes the first
  // duplicate. Conflicting end times must not authorize either recording.
  const visible = new Map(
    arenas.flatMap((a) => a.sessions.map((s) => [s.key, s] as const)),
  );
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
        area,
        monday,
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
    return recent(
      core,
      userId,
      now,
      core.storage.kv.get<Listing[]>(HISTORY) ?? [],
    )
      .slice(0, LIMIT)
      .map((row) => row.event);
  } catch {
    // A damaged Ice times module must not take down team film.
    return [];
  }
}

/** Called synchronously before deleting last week's schedule and picks. */
export function rememberIceEvents(core: Core, current: string, now: number) {
  const { kv, sql } = core.storage;
  try {
    const previous = kv.get<Listing[]>(HISTORY);
    let kept: Listing[];
    const pruning = sql
      .exec("SELECT 1 FROM sp_weeks WHERE week_start < ? LIMIT 1", current)
      .toArray().length;
    if (pruning) {
      kept = recent(core, "", now, previous ?? [])
        .filter((r) => r.listing.monday < current)
        .slice(0, LIMIT)
        .map((r) => r.listing);
    } else {
      if (!previous?.some((r) => r.endsAt <= now - TTL)) return;
      kept = previous.filter((r) => r.endsAt > now - TTL);
    }
    if (kept.length) kv.put(HISTORY, kept);
    else if (previous) kv.delete(HISTORY);
  } catch {
    // Never extend Going retention because of a malformed schedule.
    kv.delete(HISTORY);
  }
}
