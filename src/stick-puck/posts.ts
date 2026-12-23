import { Temporal } from "@js-temporal/polyfill";
import { POST_DELETED } from "../copy";
import type { Core, Post, PostKind } from "../core/module";
import { press, ticket } from "../discord/parts";
import type { Message } from "../protocol";
import { type ArenaWeek, horizonOf, listedSessions } from "./arena-week";
import { forgetMessage } from "./cleanup";
import { partsFor, splitDays } from "./layout";
import { followedRinks, PACKS, packOf, rinkSource } from "./packs/index";
import { arenaMessage } from "./render";
import { dueWeeks, publishAt } from "./schedule";
import {
  followTimes,
  groupOn,
  kindChannel,
  type SpSettings,
  serverZone,
  sharedChannel,
  spSettings,
} from "./settings";
import { addDays, localDate, weekBounds } from "./time";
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
/** Part 1 is the arena's message; a continuation is `${id}:${part}`, part >= 2. */
export const arenaPostId = (
  kind: SessionKind,
  monday: string,
  rinkId: string,
  part = 1,
) =>
  part === 1
    ? `${ID_PREFIX[kind]}:${monday}:${rinkId}`
    : `${ID_PREFIX[kind]}:${monday}:${rinkId}:${part}`;
export const spPostId = (monday: string, rinkId: string, part = 1) =>
  arenaPostId("stick-puck", monday, rinkId, part);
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
    .exec<{ parts: number; going_rev: number }>(
      "SELECT parts, going_rev FROM sp_arenas WHERE pack_id = ? AND week_start = ? AND rink_id = ? AND kind = ?",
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
    titled: sharedChannel(core),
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

/** Inside the caller's transaction, for each kind that has a channel, each due week with a snapshot and each rink of the pack that lists the kind: stores the part count and upserts the rows. A row that was retired comes back when its part is needed again; with `rearm`, a failed one does too. An arena that throws is logged and skipped. No-op without an area. */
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
  const arena = arenaWeekOf(core, pack.id, monday, rinkId, now, kind);
  if (!arena) return;
  const previous = arenaRow(core, pack.id, monday, rinkId, kind);
  const parts = partsFor(arena, previous?.parts ?? 1);
  sql.exec(
    "INSERT INTO sp_arenas (pack_id, week_start, rink_id, kind, parts) VALUES (?, ?, ?, ?, ?) ON CONFLICT(pack_id, week_start, rink_id, kind) DO UPDATE SET parts = excluded.parts",
    pack.id,
    monday,
    rinkId,
    kind,
    parts,
  );
  const first = sql
    .exec<{ publish_at: number }>(
      "SELECT publish_at FROM posts WHERE id = ?",
      arenaPostId(kind, monday, rinkId),
    )
    .toArray()[0]?.publish_at;
  const days = parts > 1 ? splitDays(arena, parts) : [];
  for (let part = 1; part <= parts; part++) {
    // A continuation with no days renders nothing; it is not woken until it has some.
    if (part > 1 && !days[part - 1]?.length) continue;
    const id = arenaPostId(kind, monday, rinkId, part);
    const old = sql
      .exec<{ channel_id: string; message_id: string | null }>(
        "SELECT channel_id, message_id FROM posts WHERE id = ?",
        id,
      )
      .toArray()[0];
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
      first ?? Math.max(at, now),
      MODULE,
      monday,
      POST_DELETED,
      rearm ? 1 : 0,
    );
  }
}

/** FNV-1a, 32 bits. */
function fnv(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16);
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
const KIND_NAME: Record<SessionKind, string> = {
  "stick-puck": "Stick and Puck",
  "drop-in": "Drop-in",
};

/** Last week's post goes once this week's stands, and a week after its end in any case. */
function replaced(
  core: Core,
  post: Post,
  kind: SessionKind,
  id: { monday: string; rinkId: string },
  zone: string,
  now: number,
): boolean {
  const end = weekEndMs(id.monday, zone);
  if (now < end) return false;
  if (now >= end + WEEK_MS) return true;
  return (
    core.storage.sql
      .exec(
        "SELECT 1 FROM posts WHERE id = ? AND channel_id = ? AND message_id IS NOT NULL",
        arenaPostId(kind, addDays(id.monday, 7), id.rinkId),
        post.channel_id,
      )
      .toArray().length > 0
  );
}

/** What the arena's post says from its week's end until next week's stands. */
function weekOver(
  pack: Pack,
  kind: SessionKind,
  rinkId: string,
): Message | null {
  const rink = pack.rinks.find((r) => r.id === rinkId);
  if (!rink) return null;
  const url = kind === "drop-in" ? (rink.dropInUrl ?? rink.url) : rink.url;
  const name = KIND_NAME[kind];
  const line = `${name} at ${rink.name} is over for this week`;
  return ticket({
    // A first line holds 60 characters: a long rink name goes under it.
    ...(line.length <= 60
      ? { say: line }
      : { say: `${name} is over for this week`, note: rink.name }),
    buttons: [press("site", url)],
  });
}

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
    if (replaced(core, post, kind, id, pack.timeZone, now)) return null;
    if (now >= weekEndMs(id.monday, pack.timeZone))
      return id.part > 1 ? null : weekOver(pack, kind, id.rinkId);
    const arena = arenaRow(core, pack.id, id.monday, id.rinkId, kind);
    if (!arena || id.part > arena.parts) return null;
    const week = arenaWeekOf(core, pack.id, id.monday, id.rinkId, now, kind);
    if (!week) return null;
    const days = splitDays(week, arena.parts)[id.part - 1] ?? [];
    if (id.part > 1 && !days.length) return null;
    return arenaMessage(week, id.part, arena.parts, days);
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
    if (replaced(core, post, kind, id, pack.timeZone, now)) return "replaced";
    if (now >= weekEndMs(id.monday, pack.timeZone)) return "ended";
    const arena = arenaRow(core, pack.id, id.monday, id.rinkId, kind);
    const week = arenaWeekOf(core, pack.id, id.monday, id.rinkId, now, kind);
    if (!arena || !week) return "none";
    const day = [week.today, id.monday].sort().at(-1);
    const started = week.sessions.filter(
      (x) => (x.spots || x.goalies) && x.startsAt * 1000 <= now,
    ).length;
    return `${arenaHash(week)}:${arena.going_rev}:${arena.parts}:${day}:${started}${week.titled ? ":titled" : ""}`;
  },
  edges(core: Core, post: Post): number[] {
    const id = parseArenaPostId(post.id);
    const s = spSettings(core.storage.sql);
    if (!id || id.kind !== kind || !s.area) return [];
    const zone = PACKS[s.area].timeZone;
    // The start of each session with spots: its spots text goes then.
    const arena = arenaWeekOf(
      core,
      s.area,
      id.monday,
      id.rinkId,
      Date.now(),
      kind,
    );
    const starts = (arena?.sessions ?? [])
      .filter((x) => x.spots || x.goalies)
      .map((x) => x.startsAt * 1000);
    // Each local midnight, the last of them the week's end.
    return starts.concat(
      Array.from(
        { length: 7 },
        (_, i) =>
          Temporal.PlainDate.from(addDays(id.monday, i + 1)).toZonedDateTime(
            zone,
          ).epochMilliseconds,
      ),
    );
  },
});

export const spWeek = arenaKind("stick-puck");
export const diWeek = arenaKind("drop-in");
