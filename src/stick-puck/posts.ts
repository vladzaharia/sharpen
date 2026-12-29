import { Temporal } from "@js-temporal/polyfill";
import { POST_DELETED } from "../copy";
import type { Core, Post, PostKind } from "../core/module";
import type { Message } from "../protocol";
import { type ArenaWeek, horizonOf, listedSessions } from "./arena-week";
import { forgetMessage } from "./cleanup";
import { followedRinks, PACKS, packOf, rinkSource } from "./packs/index";
import { FORM, iceMessage } from "./render";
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
/** Stands for every rink, in the id of a week's post and in `sp_arenas`; no rink of a pack has this id. */
export const ALL = "all";
/** The one post for a kind and a week, with every rink in it. */
export const weekPostId = (kind: SessionKind, monday: string) =>
  `${ID_PREFIX[kind]}:${monday}:${ALL}`;
// Before that a rink had a post of its own, and an older one could continue in a second message, `${id}:2`; both are taken down.
const POST_ID = /^(sp|di):(\d{4}-\d{2}-\d{2}):([a-z0-9-]+)(?::(\d+))?$/;
/** How long a post waits for rinks that were never read. */
export const LATE_MS = 15 * 60_000;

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
type ParsedId = NonNullable<ReturnType<typeof parseArenaPostId>>;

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

/** Every followed rink's week of a kind, in the pack's order. A rink followed a moment ago is left out until it was read or the late window has passed. One that throws is left out and named to `failed`; when every one does, the fault is thrown. */
export function iceWeeks(
  core: Core,
  packId: PackId,
  monday: string,
  kind: SessionKind,
  now: number,
  failed?: (rinkId: string, error: unknown) => void,
): ArenaWeek[] {
  const weeks: ArenaWeek[] = [];
  const faults: unknown[] = [];
  for (const rink of rinksOf(core, PACKS[packId], kind))
    try {
      const week = arenaWeekOf(core, packId, monday, rink.id, now, kind);
      if (!week) continue;
      // A stored week that cannot be read shows here, not in the post.
      timesOf(week);
      arenaHash(week);
      weeks.push(week);
    } catch (error) {
      failed?.(rink.id, error);
      faults.push(error);
    }
  if (!weeks.length && faults.length) throw faults[0];
  const { changedAt } = followTimes(core.storage.sql);
  const read = weeks.filter(({ status }) => status.fetchedAt !== null);
  return changedAt !== null && changedAt + LATE_MS > now && read.length
    ? read
    : weeks;
}
/** The followed rinks that list a kind. */
export const rinksOf = (core: Core, pack: Pack<PackId>, kind: SessionKind) =>
  followedRinks(pack, spSettings(core.storage.sql)).filter((rink) =>
    rinkSource(rink, kind),
  );

/** Inside the caller's transaction, for each kind that has a channel, each due week with a snapshot: upserts the one post of its rinks, pinned until it is deleted, then retires those that must go, so that they are deleted before the next is sent. A row that was retired comes back, and one whose message was deleted in Discord does once; with `rearm`, a failed one does too. A week that throws is logged and skipped. No-op without an area. */
export function syncArenaPosts(core: Core, now: number, rearm = false): void {
  const s = spSettings(core.storage.sql);
  const pack = packOf(s.area);
  if (!pack) return;
  const zone = serverZone(core);
  const logged =
    (kind: SessionKind, week: string) => (rinkId: string, error: unknown) =>
      console.error(
        JSON.stringify({
          event: "sp_arena_sync_failed",
          kind,
          rinkId,
          week,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
  for (const kind of SESSION_KINDS) {
    const channel = kindChannel(core, kind);
    if (!channel) continue;
    for (const monday of dueWeeks(now, s, pack, zone)) {
      const snapshot = spSnapshot(core, pack.id, monday);
      if (!snapshot) continue;
      const failed = logged(kind, monday);
      try {
        syncWeek(
          core,
          now,
          rearm,
          { s, kind, channel, pack, zone, monday, snapshot },
          failed,
        );
      } catch (error) {
        failed(ALL, error);
      }
    }
    for (const post of postsOf(core, kind).filter(({ active }) => active))
      try {
        if (gone(core, post, kind, now))
          core.storage.sql.exec(
            "UPDATE posts SET active = 0 WHERE id = ?",
            post.id,
          );
      } catch (error) {
        logged(kind, post.subject ?? "")(ALL, error);
      }
  }
}

const postsOf = (core: Core, kind: SessionKind) =>
  core.storage.sql
    .exec<Post>(
      "SELECT * FROM posts WHERE module = ? AND kind = ? AND (active = 1 OR message_id IS NOT NULL)",
      MODULE,
      POST_KINDS[kind],
    )
    .toArray();

function syncWeek(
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
  failed: (rinkId: string, error: unknown) => void,
): void {
  const { s, kind, channel, pack, zone, monday, snapshot } = week;
  const sql = core.storage.sql;
  const rinks = rinksOf(core, pack, kind);
  if (!rinks.length) return;
  const at = publishAt(monday, s.postDay, s.postHour, zone);
  const id = weekPostId(kind, monday);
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
  // Rinks that were never read are waited for, after the post time and after a follow, rather than posted as unread and edited soon after; once the late window has passed the absence is true. A post that stands is edited as always.
  const { changedAt } = followTimes(sql);
  if (
    !(old && (old.active || old.message_id)) &&
    now < Math.max(at, changedAt ?? 0) + LATE_MS &&
    rinks.some(
      ({ id }) =>
        !snapshot.rinks.some(
          (r) => r.id === id && kindOf(r) === kind && r.fetchedAt !== null,
        ),
    )
  )
    return;
  // Written before anything can stop here: the wake looks for it, and a week it finds has been looked at.
  sql.exec(
    "INSERT INTO sp_arenas (pack_id, week_start, rink_id, kind) VALUES (?, ?, ?, ?) ON CONFLICT(pack_id, week_start, rink_id, kind) DO NOTHING",
    pack.id,
    monday,
    ALL,
    kind,
  );
  const weeks = iceWeeks(core, pack.id, monday, kind, now, failed);
  // A week that was posted and has a time left to start is moved or posted again like any other. Otherwise the next week's post replaces it: one that is there, or one that is due and would take down a post made now.
  if (
    (followed(core, channel, kind, monday) ||
      (!(old?.active && old.channel_id === channel) &&
        publishAt(addDays(monday, 7), s.postDay, s.postHour, zone) <= now)) &&
    !(
      weeks.some(unstarted) &&
      (old || postsOf(core, kind).some(({ subject }) => subject === monday))
    )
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
      ALL,
      kind,
    ).rowsWritten > 0;
  if (old?.message_id && old.channel_id !== channel)
    forgetMessage(sql, old.channel_id, old.message_id);
  sql.exec(
    `INSERT INTO posts (id, kind, channel_id, expires_at, publish_at, next_attempt, module, subject, pin)
     VALUES (?, ?, ?, ?, ?, 0, ?, ?, 1)
     ON CONFLICT(id) DO UPDATE SET
       message_id = CASE WHEN posts.channel_id <> excluded.channel_id OR posts.last_error = ? THEN NULL ELSE posts.message_id END,
       channel_id = excluded.channel_id, active = 1, pin = 1,
       revision = posts.revision + 1, generation = posts.generation + 1, attempts = 0, next_attempt = 0
     WHERE posts.channel_id <> excluded.channel_id
       OR (posts.active = 1 AND posts.pin = 0)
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
/** Whether the next week's post has its row in the channel: it goes out, or waits for this one to go. */
const followed = (
  core: Core,
  channel: string,
  kind: SessionKind,
  monday: string,
) =>
  core.storage.sql
    .exec(
      "SELECT 1 FROM posts WHERE id = ? AND channel_id = ? AND active = 1",
      weekPostId(kind, addDays(monday, 7)),
      channel,
    )
    .toArray().length > 0;
const unstarted = (week: ArenaWeek) =>
  timesOf(week).some((time) => !time.started);

/** Whether a post has to go: its channel, area or rinks are no longer the server's, its week ended a week ago, or the next week's takes its place and no time of any rink is still to start. A post of one rink goes once the post of all rinks stands, and is never sent. */
function gone(core: Core, post: Post, kind: SessionKind, now: number): boolean {
  const id = parseArenaPostId(post.id);
  const s = spSettings(core.storage.sql);
  if (
    !id ||
    id.kind !== kind ||
    !s.area ||
    post.channel_id !== kindChannel(core, kind) ||
    now >= weekEndMs(id.monday, PACKS[s.area].timeZone) + WEEK_MS
  )
    return true;
  if (
    id.rinkId !== ALL &&
    (id.part > 1 ||
      !post.message_id ||
      !arenaWeekOf(core, s.area, id.monday, id.rinkId, now, kind) ||
      core.storage.sql
        .exec(
          "SELECT 1 FROM posts WHERE id = ? AND channel_id = ? AND active = 1 AND message_id IS NOT NULL",
          weekPostId(kind, id.monday),
          post.channel_id,
        )
        .toArray().length)
  )
    return true;
  const weeks = iceWeeks(core, s.area, id.monday, kind, now);
  return (
    !weeks.length ||
    (followed(core, post.channel_id, kind, id.monday) && !weeks.some(unstarted))
  );
}

/** Who goes at all of these rinks. */
export const skatingAt = (core: Core, weeks: ArenaWeek[]) =>
  skatingOf(core, {
    ...(weeks[0] as ArenaWeek),
    going: new Map(weeks.flatMap(({ going }) => [...going])),
  });

const arenaKind = (kind: SessionKind): PostKind => ({
  ring: "ice.week",
  /** A week's first message waits until the finished one is deleted, so the channel never shows both. */
  waits(core: Core, post: Post): boolean {
    const now = Date.now();
    if (post.message_id || gone(core, post, kind, now)) return false;
    return (
      core.storage.sql
        .exec("SELECT 1 FROM sp_cleanup WHERE channel_id = ?", post.channel_id)
        .toArray().length > 0 ||
      postsOf(core, kind).some(
        (one) =>
          one.message_id &&
          one.channel_id === post.channel_id &&
          (one.subject ?? "") < (post.subject ?? "") &&
          gone(core, one, kind, now),
      )
    );
  },
  render(core: Core, post: Post): Message | null {
    const now = Date.now();
    if (gone(core, post, kind, now)) return null;
    const { monday, rinkId } = parseArenaPostId(post.id) as ParsedId;
    const area = spSettings(core.storage.sql).area as PackId;
    const weeks = iceWeeks(core, area, monday, kind, now).filter(
      ({ rink }) => rinkId === ALL || rink.id === rinkId,
    );
    return weeks.length ? iceMessage(weeks, skatingAt(core, weeks)) : null;
  },
  phase(core: Core, post: Post): string {
    const now = Date.now();
    if (gone(core, post, kind, now)) return "gone";
    const { monday, rinkId } = parseArenaPostId(post.id) as ParsedId;
    // A post of one rink stays as it is until the post of all rinks stands.
    if (rinkId !== ALL) return post.published_phase;
    const area = spSettings(core.storage.sql).area as PackId;
    if (now >= weekEndMs(monday, PACKS[area].timeZone)) return "ended";
    const weeks = iceWeeks(core, area, monday, kind, now);
    const rinks = weeks.map((week) => [
      week.rink.id,
      arenaHash(week),
      arenaRow(core, area, monday, week.rink.id, kind)?.going_rev ?? 0,
    ]);
    const started = weeks
      .flatMap(({ sessions }) => sessions)
      .filter(({ startsAt }) => startsAt * 1000 <= now).length;
    return `${FORM}:${fnv(JSON.stringify(rinks))}:${weeks[0]?.today}:${started}`;
  },
  edges(core: Core, post: Post): number[] {
    const id = parseArenaPostId(post.id);
    const s = spSettings(core.storage.sql);
    if (!id || id.kind !== kind || !s.area) return [];
    const zone = PACKS[s.area].timeZone;
    const { changedAt } = followTimes(core.storage.sql);
    return [
      // A time leaves the post when it starts.
      ...iceWeeks(core, s.area, id.monday, kind, Date.now()).flatMap(
        ({ sessions }) => sessions.map(({ startsAt }) => startsAt * 1000),
      ),
      // A rink followed a moment ago is in the post from here on, read or not.
      ...(changedAt === null ? [] : [changedAt + LATE_MS]),
      // Each local midnight from the earliest posting day, six before Monday, to the week's end: the words for a day change there.
      ...Array.from(
        { length: 14 },
        (_, i) =>
          Temporal.PlainDate.from(addDays(id.monday, i - 6)).toZonedDateTime(
            zone,
          ).epochMilliseconds,
      ),
    ];
  },
});

export const spWeek = arenaKind("stick-puck");
export const diWeek = arenaKind("drop-in");
