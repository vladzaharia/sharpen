import { Temporal } from "@js-temporal/polyfill";
import { POST_DELETED } from "../copy";
import type { Core, Post, PostKind } from "../core/module";
import type { Message } from "../protocol";
import { forgetMessage } from "./cleanup";
import { partsFor, splitDays } from "./layout";
import { PACKS, packOf } from "./packs";
import { type ArenaWeek, arenaMessage } from "./render";
import { dueWeeks, publishAt } from "./schedule";
import { type SpSettings, serverZone, spChannel, spSettings } from "./settings";
import { addDays, localDate, weekBounds } from "./time";
import type { Pack, PackId, Session, WeekSnapshot } from "./types";

export const SP_KIND = "sp-week";
const MODULE = "stick-puck";
/** Part 1 is the arena's message; a continuation is `${id}:${part}`, part >= 2. */
export const spPostId = (monday: string, rinkId: string, part = 1) =>
  part === 1 ? `sp:${monday}:${rinkId}` : `sp:${monday}:${rinkId}:${part}`;
const POST_ID = /^sp:(\d{4}-\d{2}-\d{2}):([a-z0-9-]+)(?::(\d+))?$/;
const LATE_MS = 15 * 60_000;

export const parseSpPostId = (id: string) => {
  const match = POST_ID.exec(id);
  return match
    ? {
        monday: match[1] as string,
        rinkId: match[2] as string,
        part: Number(match[3] ?? 1),
      }
    : null;
};

/** Parsed snapshots by object, week and version: a stored snapshot is parsed once while the object lives. */
const parsed = new WeakMap<object, Map<string, WeekSnapshot>>();
const KEPT = 8;

/** The stored snapshot of a week. */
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
  // Interim: only plain Stick and Puck reaches Discord until drop-ins have their own posts, in the shape stored before drop-ins so the post hashes do not change.
  const snapshot: WeekSnapshot = {
    ...full,
    sessions: full.sessions
      .filter((s) => (s.kind ?? "stick-puck") === "stick-puck" && !s.group)
      .map((s) => ({
        rinkId: s.rinkId,
        ref: s.ref,
        startsAt: s.startsAt,
        endsAt: s.endsAt,
        ...(s.surface === undefined ? {} : { surface: s.surface }),
        ...(s.spots === undefined ? {} : { spots: s.spots }),
      })) as Session[],
    rinks: full.rinks
      .filter((r) => (r.kind ?? "stick-puck") === "stick-puck")
      .map((r) => ({ id: r.id, fetchedAt: r.fetchedAt, stale: r.stale })),
  };
  if (cache.size >= KEPT) cache.delete(cache.keys().next().value as string);
  cache.set(key, snapshot);
  return snapshot;
}

const arenaRow = (core: Core, pack: PackId, monday: string, rinkId: string) =>
  core.storage.sql
    .exec<{ parts: number; going_rev: number }>(
      "SELECT parts, going_rev FROM sp_arenas WHERE pack_id = ? AND week_start = ? AND rink_id = ?",
      pack,
      monday,
      rinkId,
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

/** One arena's week from the stored snapshot and picks; null without a snapshot or for a rink the pack lacks. */
export function arenaWeekOf(
  core: Core,
  packId: PackId,
  monday: string,
  rinkId: string,
  now: number,
): ArenaWeek | null {
  const pack = PACKS[packId];
  const rink = pack.rinks.find((r) => r.id === rinkId);
  const snapshot = spSnapshot(core, packId, monday);
  if (!rink || !snapshot) return null;
  return {
    pack,
    rink,
    kind: "stick-puck",
    titled: false,
    monday,
    today: localDate(Math.floor(now / 1000), pack.timeZone),
    now,
    sessions: snapshot.sessions.filter((s) => s.rinkId === rinkId),
    status: snapshot.rinks.find((r) => r.id === rinkId) ?? {
      id: rinkId,
      fetchedAt: null,
      stale: false,
    },
    going: goingFor(core.storage.sql, packId, monday, rinkId),
  };
}

const weekEndMs = (monday: string, zone: string) =>
  weekBounds(monday, zone).end * 1000;

/** Inside the caller's transaction, for each due week with a snapshot and each rink of the pack: stores the part count and upserts the rows. A row that was retired comes back when its part is needed again; with `rearm`, a failed one does too. An arena that throws is logged and skipped. No-op without area or channel. */
export function syncArenaPosts(core: Core, now: number, rearm = false): void {
  const s = spSettings(core.storage.sql);
  const channel = spChannel(core);
  const pack = packOf(s.area);
  if (!pack || !channel) return;
  const zone = serverZone(core);
  for (const monday of dueWeeks(now, s, pack, zone)) {
    const snapshot = spSnapshot(core, pack.id, monday);
    if (!snapshot) continue;
    for (const rink of pack.rinks)
      try {
        syncArena(
          core,
          now,
          rearm,
          { s, channel, pack, zone, monday, snapshot },
          rink.id,
        );
      } catch (error) {
        console.error(
          JSON.stringify({
            event: "sp_arena_sync_failed",
            rinkId: rink.id,
            week: monday,
            error: error instanceof Error ? error.message : String(error),
          }),
        );
      }
  }
}

function syncArena(
  core: Core,
  now: number,
  rearm: boolean,
  week: {
    s: SpSettings;
    channel: string;
    pack: Pack;
    zone: string;
    monday: string;
    snapshot: WeekSnapshot;
  },
  rinkId: string,
): void {
  const { s, channel, pack, zone, monday, snapshot } = week;
  const sql = core.storage.sql;
  const at = publishAt(monday, s.postDay, s.postHour, zone);
  if (!snapshot.rinks.some((r) => r.fetchedAt !== null) && now < at + LATE_MS)
    return;
  const arena = arenaWeekOf(core, pack.id, monday, rinkId, now);
  if (!arena) return;
  const previous = arenaRow(core, pack.id, monday, rinkId);
  const parts = partsFor(arena, previous?.parts ?? 1);
  sql.exec(
    "INSERT INTO sp_arenas (pack_id, week_start, rink_id, parts) VALUES (?, ?, ?, ?) ON CONFLICT(pack_id, week_start, rink_id) DO UPDATE SET parts = excluded.parts",
    pack.id,
    monday,
    rinkId,
    parts,
  );
  const first = sql
    .exec<{ publish_at: number }>(
      "SELECT publish_at FROM posts WHERE id = ?",
      spPostId(monday, rinkId),
    )
    .toArray()[0]?.publish_at;
  const days = parts > 1 ? splitDays(arena, parts) : [];
  for (let part = 1; part <= parts; part++) {
    // A continuation with no days renders nothing; it is not woken until it has some.
    if (part > 1 && !days[part - 1]?.length) continue;
    const id = spPostId(monday, rinkId, part);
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
      SP_KIND,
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

/** Everything one arena's message shows from the snapshot: its sessions and whether its rink loaded. */
function arenaHash(week: ArenaWeek): string {
  return fnv(
    JSON.stringify([
      week.sessions,
      week.status.fetchedAt !== null,
      week.status.stale,
    ]),
  );
}

export const spWeek: PostKind = {
  render(core: Core, post: Post): Message | null {
    const id = parseSpPostId(post.id);
    const s = spSettings(core.storage.sql);
    const now = Date.now();
    if (!id || !s.area || post.channel_id !== spChannel(core)) return null;
    const pack = PACKS[s.area];
    if (now >= weekEndMs(id.monday, pack.timeZone)) return null;
    const arena = arenaRow(core, pack.id, id.monday, id.rinkId);
    if (!arena || id.part > arena.parts) return null;
    const week = arenaWeekOf(core, pack.id, id.monday, id.rinkId, now);
    if (!week) return null;
    const days = splitDays(week, arena.parts)[id.part - 1] ?? [];
    if (id.part > 1 && !days.length) return null;
    return arenaMessage(week, id.part, arena.parts, days);
  },
  phase(core: Core, post: Post): string {
    const id = parseSpPostId(post.id);
    const s = spSettings(core.storage.sql);
    if (!id || !s.area) return "none";
    const pack = PACKS[s.area];
    const now = Date.now();
    if (now >= weekEndMs(id.monday, pack.timeZone)) return "ended";
    const arena = arenaRow(core, pack.id, id.monday, id.rinkId);
    const week = arenaWeekOf(core, pack.id, id.monday, id.rinkId, now);
    if (!arena || !week) return "none";
    const day = [week.today, id.monday].sort().at(-1);
    const started = week.sessions.filter(
      (s) => s.spots && s.startsAt * 1000 <= now,
    ).length;
    return `${arenaHash(week)}:${arena.going_rev}:${arena.parts}:${day}:${started}`;
  },
  edges(core: Core, post: Post): number[] {
    const id = parseSpPostId(post.id);
    const s = spSettings(core.storage.sql);
    if (!id || !s.area) return [];
    const zone = PACKS[s.area].timeZone;
    // The start of each session with spots: its spots text goes then.
    const arena = arenaWeekOf(core, s.area, id.monday, id.rinkId, Date.now());
    const starts = (arena?.sessions ?? [])
      .filter((x) => x.spots)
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
};
