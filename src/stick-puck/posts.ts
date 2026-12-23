import { Temporal } from "@js-temporal/polyfill";
import { POST_DELETED } from "../copy";
import type { Core, Post, PostKind } from "../core/module";
import type { Message } from "../protocol";
import { type ArenaWeek, horizonOf, listedSessions } from "./arena-week";
import { forgetMessage } from "./cleanup";
import { followedRinks, PACKS, packOf, rinkSource } from "./packs/index";
import { arenaMessage } from "./render";
import { dueWeeks, publishAt } from "./schedule";
import {
  followTimes,
  groupOn,
  kindChannel,
  type SpSettings,
  serverZone,
  spSettings,
} from "./settings";
import { addDays, localDate, weekBounds } from "./time";
import { fnv, skatingOf, timesOf } from "./times";
import {
  DI_KIND,
  kindOf,
  type Pack,
  type PackId,
  type RinkStatus,
  SESSION_KINDS,
  type Session,
  type SessionKind,
  SP_KIND,
  type WeekSnapshot,
} from "./types";

export { DI_KIND, SP_KIND };

const MODULE = "stick-puck";
const POST_KINDS: Record<SessionKind, string> = {
  "stick-puck": SP_KIND,
  "drop-in": DI_KIND,
};
const ID_PREFIX: Record<SessionKind, string> = {
  "stick-puck": "sp",
  "drop-in": "di",
};
export const arenaPostId = (
  kind: SessionKind,
  monday: string,
  rinkId: string,
) => `${ID_PREFIX[kind]}:${monday}:${rinkId}`;
export const spPostId = (monday: string, rinkId: string) =>
  arenaPostId("stick-puck", monday, rinkId);
// An older week could continue in a second message, `${id}:2`; it is taken down.
const POST_ID = /^(sp|di):(\d{4}-\d{2}-\d{2}):([a-z0-9-]+)(?::(\d+))?$/;
const LATE_MS = 15 * 60_000;

export const parseArenaPostId = (id: string) => {
  const match = POST_ID.exec(id);
  return match
    ? {
        kind: (match[1] === "di" ? "drop-in" : "stick-puck") as SessionKind,
        monday: match[2] as string,
        rinkId: match[3] as string,
        part: Number(match[4] ?? 1),
      }
    : null;
};

/** Parsed snapshots by object, week and version: a stored snapshot is parsed once while the object lives. */
const parsed = new WeakMap<object, Map<string, WeekSnapshot>>();
const KEPT = 8;

/** A parsed snapshot's sessions and statuses by "rinkId:kind", built once with the parse. */
type SnapshotIndex = {
  sessions: Map<string, Session[]>;
  status: Map<string, RinkStatus>;
};
const indexes = new WeakMap<WeekSnapshot, SnapshotIndex>();
/** How many indexes were built; a test reads it to see each parse indexed once. */
export const snapshotIndexBuilds = { count: 0 };
const arenaKey = (rinkId: string, kind: SessionKind) => `${rinkId}:${kind}`;

function indexOf(snapshot: WeekSnapshot): SnapshotIndex {
  const kept = indexes.get(snapshot);
  if (kept) return kept;
  snapshotIndexBuilds.count++;
  const built: SnapshotIndex = { sessions: new Map(), status: new Map() };
  for (const session of snapshot.sessions) {
    const key = arenaKey(session.rinkId, kindOf(session));
    const list = built.sessions.get(key);
    if (list) list.push(session);
    else built.sessions.set(key, [session]);
  }
  for (const rink of snapshot.rinks) {
    const key = arenaKey(rink.id, kindOf(rink));
    if (!built.status.has(key)) built.status.set(key, rink);
  }
  indexes.set(snapshot, built);
  return built;
}

/** The stored snapshot of a week, every session and rink carrying its kind. */
export function spSnapshot(
  core: Core,
  pack: PackId,
  monday: string,
): WeekSnapshot | null {
  const sql = core.storage.sql;
  const row = sql
    .exec<{ version: string }>(
      "SELECT version FROM sp_weeks WHERE pack_id = ? AND week_start = ?",
      pack,
      monday,
    )
    .toArray()[0];
  if (!row) return null;
  const cache = parsed.get(core.storage) ?? new Map<string, WeekSnapshot>();
  parsed.set(core.storage, cache);
  const key = `${pack}:${monday}:${row.version}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const stored = sql
    .exec<{ snapshot: string }>(
      "SELECT snapshot FROM sp_weeks WHERE pack_id = ? AND week_start = ?",
      pack,
      monday,
    )
    .one();
  const full = JSON.parse(stored.snapshot) as WeekSnapshot;
  // Snapshots stored before drop-ins carry no kind: they are Stick and Puck.
  const snapshot: WeekSnapshot = {
    ...full,
    sessions: full.sessions.map((x) => ({ ...x, kind: kindOf(x) })),
    rinks: full.rinks.map((r) => ({ ...r, kind: kindOf(r) })),
  };
  if (cache.size >= KEPT) cache.delete(cache.keys().next().value as string);
  cache.set(key, snapshot);
  return snapshot;
}

const arenaRow = (
  core: Core,
  pack: PackId,
  monday: string,
  rinkId: string,
  kind: SessionKind,
) =>
  core.storage.sql
    .exec<{ going_rev: number }>(
      "SELECT going_rev FROM sp_arenas WHERE pack_id = ? AND week_start = ? AND rink_id = ? AND kind = ?",
      pack,
      monday,
      rinkId,
      kind,
    )
    .toArray()[0];

/** Who is going to each session of an arena's week, in the order they joined. */
export function goingFor(
  sql: Pick<SqlStorage, "exec">,
  packId: PackId,
  monday: string,
  rinkId: string,
): Map<string, string[]> {
  const going = new Map<string, string[]>();
  for (const row of sql
    .exec<{ session_key: string; user_id: string }>(
      "SELECT session_key, user_id FROM sp_going WHERE pack_id = ? AND week_start = ? AND rink_id = ? ORDER BY joined_at, rowid",
      packId,
      monday,
      rinkId,
    )
    .toArray())
    going.set(row.session_key, [
      ...(going.get(row.session_key) ?? []),
      row.user_id,
    ]);
  return going;
}

/** Who is going in goal to each session of an arena's week, in the order they joined; a subset of goingFor. */
export function goaliesFor(
  sql: Pick<SqlStorage, "exec">,
  packId: PackId,
  monday: string,
  rinkId: string,
): Map<string, string[]> {
  const goalies = new Map<string, string[]>();
  for (const row of sql
    .exec<{ session_key: string; user_id: string }>(
      "SELECT session_key, user_id FROM sp_going WHERE pack_id = ? AND week_start = ? AND rink_id = ? AND role = 'goalie' ORDER BY joined_at, rowid",
      packId,
      monday,
      rinkId,
    )
    .toArray())
    goalies.set(row.session_key, [
      ...(goalies.get(row.session_key) ?? []),
      row.user_id,
    ]);
  return goalies;
}

/** One arena's week of a kind from the stored snapshot and picks, with the groups the server posts; null without a snapshot or for a rink the pack lacks. */
export function arenaWeekOf(
  core: Core,
  packId: PackId,
  monday: string,
  rinkId: string,
  now: number,
  kind: SessionKind = "stick-puck",
): ArenaWeek | null {
  const pack = PACKS[packId];
  const settings = spSettings(core.storage.sql);
  const rink = followedRinks(pack, settings).find((r) => r.id === rinkId);
  const snapshot = spSnapshot(core, packId, monday);
  if (!rink || !snapshot) return null;
  const index = indexOf(snapshot);
  return {
    pack,
    rink,
    kind,
    monday,
    today: localDate(Math.floor(now / 1000), pack.timeZone),
    now,
    sessions: (index.sessions.get(arenaKey(rinkId, kind)) ?? []).filter((s) =>
      groupOn(settings, kind, s.group, s.name),
    ),
    status: index.status.get(arenaKey(rinkId, kind)) ?? {
      id: rinkId,
      fetchedAt: null,
      stale: false,
    },
    going: goingFor(core.storage.sql, packId, monday, rinkId),
    goalies: goaliesFor(core.storage.sql, packId, monday, rinkId),
  };
}

const weekEndMs = (monday: string, zone: string) =>
  weekBounds(monday, zone).end * 1000;

/** Inside the caller's transaction, for each kind that has a channel, each due week with a snapshot and each rink of the pack that lists the kind: upserts its row. A row that was retired comes back, and one whose message was deleted in Discord does once; with `rearm`, a failed one does too. An arena that throws is logged and skipped. No-op without an area. */
export function syncArenaPosts(core: Core, now: number, rearm = false): void {
  const s = spSettings(core.storage.sql);
  const pack = packOf(s.area);
  if (!pack) return;
  const zone = serverZone(core);
  for (const kind of SESSION_KINDS) {
    const channel = kindChannel(core, kind);
    if (!channel) continue;
    for (const monday of dueWeeks(now, s, pack, zone)) {
      const snapshot = spSnapshot(core, pack.id, monday);
      if (!snapshot) continue;
      for (const rink of followedRinks(pack, s)) {
        if (!rinkSource(rink, kind)) continue;
        try {
          syncArena(
            core,
            now,
            rearm,
            { s, kind, channel, pack, zone, monday, snapshot },
            rink.id,
          );
        } catch (error) {
          console.error(
            JSON.stringify({
              event: "sp_arena_sync_failed",
              kind,
              rinkId: rink.id,
              week: monday,
              error: error instanceof Error ? error.message : String(error),
            }),
          );
        }
      }
    }
  }
}

function syncArena(
  core: Core,
  now: number,
  rearm: boolean,
  week: {
    s: SpSettings;
    kind: SessionKind;
    channel: string;
    pack: Pack<PackId>;
    zone: string;
    monday: string;
    snapshot: WeekSnapshot;
  },
  rinkId: string,
): void {
  const { s, kind, channel, pack, zone, monday, snapshot } = week;
  const sql = core.storage.sql;
  const at = publishAt(monday, s.postDay, s.postHour, zone);
  if (
    !snapshot.rinks.some((r) => kindOf(r) === kind && r.fetchedAt !== null) &&
    now < at + LATE_MS
  )
    return;
  // A rink followed a moment ago that the feed has not loaded waits for its first fetch rather than posting "Schedule not available" and editing it soon after; once the late window has passed the absence is true. A rink with a post is edited as always.
  const { changedAt } = followTimes(sql);
  if (
    changedAt !== null &&
    changedAt + LATE_MS > now &&
    !snapshot.rinks.some(
      (r) => r.id === rinkId && kindOf(r) === kind && r.fetchedAt !== null,
    ) &&
    !sql
      .exec(
        "SELECT 1 FROM posts WHERE id = ? AND (active = 1 OR message_id IS NOT NULL)",
        arenaPostId(kind, monday, rinkId),
      )
      .toArray().length
  )
    return;
  const view = arenaWeekOf(core, pack.id, monday, rinkId, now, kind);
  if (!view) return;
  sql.exec(
    "INSERT INTO sp_arenas (pack_id, week_start, rink_id, kind) VALUES (?, ?, ?, ?) ON CONFLICT(pack_id, week_start, rink_id, kind) DO NOTHING",
    pack.id,
    monday,
    rinkId,
    kind,
  );
  const id = arenaPostId(kind, monday, rinkId);
  const old = sql
    .exec<{
      channel_id: string;
      message_id: string | null;
      publish_at: number;
      active: number;
      last_error: string | null;
    }>(
      "SELECT channel_id, message_id, publish_at, active, last_error FROM posts WHERE id = ?",
      id,
    )
    .toArray()[0];
  // A week that was posted and has a time left to start is moved or posted again like any other. Otherwise the next week's post replaces it: one that stands, or one that is due and would take down a post made now.
  if (
    (followed(core, channel, kind, { monday, rinkId }) ||
      (!(old?.active && old.channel_id === channel) &&
        publishAt(addDays(monday, 7), s.postDay, s.postHour, zone) <= now)) &&
    !(old && unstarted(view))
  )
    return;
  // A message deleted in Discord is posted again once; the second time it stays away.
  const again =
    old?.active === 0 &&
    old.last_error === POST_DELETED &&
    sql.exec(
      "UPDATE sp_arenas SET reposted = 1 WHERE pack_id = ? AND week_start = ? AND rink_id = ? AND kind = ? AND reposted = 0",
      pack.id,
      monday,
      rinkId,
      kind,
    ).rowsWritten > 0;
  if (old?.message_id && old.channel_id !== channel)
    forgetMessage(sql, old.channel_id, old.message_id);
  sql.exec(
    `INSERT INTO posts (id, kind, channel_id, expires_at, publish_at, next_attempt, module, subject)
     VALUES (?, ?, ?, ?, ?, 0, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       message_id = CASE WHEN posts.channel_id <> excluded.channel_id OR posts.last_error = ? THEN NULL ELSE posts.message_id END,
       channel_id = excluded.channel_id, active = 1,
       revision = posts.revision + 1, generation = posts.generation + 1, attempts = 0, next_attempt = 0
     WHERE posts.channel_id <> excluded.channel_id
       OR (posts.active = 0 AND (posts.last_error IS NULL OR ?))`,
    id,
    POST_KINDS[kind],
    channel,
    weekEndMs(monday, pack.timeZone),
    old?.publish_at ?? Math.max(at, now),
    MODULE,
    monday,
    POST_DELETED,
    rearm || again ? 1 : 0,
  );
}

/** A session as stored before drop-ins, with a drop-in's own fields added only when it has them: a plain Stick and Puck arena hashes as it always did, so an upgrade edits nothing. */
const hashed = (s: Session) => ({
  rinkId: s.rinkId,
  ref: s.ref,
  startsAt: s.startsAt,
  endsAt: s.endsAt,
  ...(s.surface === undefined ? {} : { surface: s.surface }),
  ...(s.lockerRooms && { lockerRooms: s.lockerRooms }),
  ...(s.posting && { posting: s.posting }),
  ...(s.spots === undefined ? {} : { spots: s.spots }),
  ...(s.name === undefined ? {} : { name: s.name }),
  ...(s.goalies === undefined ? {} : { goalies: s.goalies }),
  ...(s.group === undefined ? {} : { group: s.group }),
});

/** Everything one arena's message shows from the snapshot: its sessions and whether its rink loaded. */
export function arenaHash(week: ArenaWeek): string {
  // What the horizon shows, not the date it moves to each day: a fully listed week hashes as one with no horizon.
  const horizon = horizonOf(week.status, week.monday, week.today);
  return fnv(
    JSON.stringify([
      listedSessions(week, horizon).map(hashed),
      week.status.fetchedAt !== null,
      week.status.stale,
      ...(horizon.state === "listed" ? [] : [horizon]),
    ]),
  );
}

const WEEK_MS = 7 * 24 * 3_600_000;
/** Whether the next week's post stands in the channel. */
const followed = (
  core: Core,
  channel: string,
  kind: SessionKind,
  { monday, rinkId }: { monday: string; rinkId: string },
) =>
  core.storage.sql
    .exec(
      "SELECT 1 FROM posts WHERE id = ? AND channel_id = ? AND active = 1 AND message_id IS NOT NULL",
      arenaPostId(kind, addDays(monday, 7), rinkId),
      channel,
    )
    .toArray().length > 0;
/** A week's post goes once the next week's stands and no time of it is still to start, and a week after its end in any case. */
const replaced = (
  core: Core,
  post: Post,
  kind: SessionKind,
  id: { monday: string; rinkId: string },
  pack: Pack<PackId>,
  now: number,
) =>
  now >= weekEndMs(id.monday, pack.timeZone) + WEEK_MS ||
  (followed(core, post.channel_id, kind, id) &&
    !unstarted(arenaWeekOf(core, pack.id, id.monday, id.rinkId, now, kind)));
const unstarted = (week: ArenaWeek | null) =>
  week !== null && timesOf(week).some((time) => !time.started);

const arenaKind = (kind: SessionKind): PostKind => ({
  ring: "ice.week",
  render(core: Core, post: Post): Message | null {
    const id = parseArenaPostId(post.id);
    const s = spSettings(core.storage.sql);
    const now = Date.now();
    if (
      !id ||
      id.kind !== kind ||
      !s.area ||
      post.channel_id !== kindChannel(core, kind)
    )
      return null;
    const pack = PACKS[s.area];
    if (replaced(core, post, kind, id, pack, now)) return null;
    if (id.part > 1) return null;
    const week = arenaWeekOf(core, pack.id, id.monday, id.rinkId, now, kind);
    return week && arenaMessage(week, skatingOf(core, week));
  },
  phase(core: Core, post: Post): string {
    const id = parseArenaPostId(post.id);
    const s = spSettings(core.storage.sql);
    if (
      !id ||
      id.kind !== kind ||
      !s.area ||
      post.channel_id !== kindChannel(core, kind)
    )
      return "none";
    const pack = PACKS[s.area];
    const now = Date.now();
    if (replaced(core, post, kind, id, pack, now)) return "replaced";
    if (now >= weekEndMs(id.monday, pack.timeZone)) return "ended";
    const arena = arenaRow(core, pack.id, id.monday, id.rinkId, kind);
    const week = arenaWeekOf(core, pack.id, id.monday, id.rinkId, now, kind);
    if (!arena || !week || id.part > 1) return "none";
    const started = week.sessions.filter(
      (x) => x.startsAt * 1000 <= now,
    ).length;
    return `ticket:${arenaHash(week)}:${arena.going_rev}:${week.today}:${started}`;
  },
  edges(core: Core, post: Post): number[] {
    const id = parseArenaPostId(post.id);
    const s = spSettings(core.storage.sql);
    if (!id || id.kind !== kind || !s.area) return [];
    const zone = PACKS[s.area].timeZone;
    // A time leaves the post when it starts.
    const arena = arenaWeekOf(
      core,
      s.area,
      id.monday,
      id.rinkId,
      Date.now(),
      kind,
    );
    const starts = (arena?.sessions ?? []).map((x) => x.startsAt * 1000);
    // Each local midnight from the earliest posting day, six before Monday, to the week's end: the words for a day change there.
    return starts.concat(
      Array.from(
        { length: 14 },
        (_, i) =>
          Temporal.PlainDate.from(addDays(id.monday, i - 6)).toZonedDateTime(
            zone,
          ).epochMilliseconds,
      ),
    );
  },
});

export const spWeek = arenaKind("stick-puck");
export const diWeek = arenaKind("drop-in");
