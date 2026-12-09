import { Temporal } from "@js-temporal/polyfill";
import type { Core, Post, PostKind } from "../core/module";
import type { Message } from "../protocol";
import { partsFor, splitDays } from "./layout";
import { PACKS, packOf } from "./packs";
import { type ArenaWeek, arenaMessage } from "./render";
import { dueWeeks, publishAt } from "./schedule";
import { serverZone, spChannel, spSettings } from "./settings";
import { addDays, localDate, weekBounds } from "./time";
import type { PackId, WeekSnapshot } from "./types";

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

/** The stored snapshot of a week. */
export function spSnapshot(
  core: Core,
  pack: PackId,
  monday: string,
): WeekSnapshot | null {
  const row = core.storage.sql
    .exec<{ snapshot: string }>(
      "SELECT snapshot FROM sp_weeks WHERE pack_id = ? AND week_start = ?",
      pack,
      monday,
    )
    .toArray()[0];
  return row ? (JSON.parse(row.snapshot) as WeekSnapshot) : null;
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
  const going = new Map<string, string[]>();
  for (const row of core.storage.sql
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
  return {
    pack,
    rink,
    monday,
    today: localDate(Math.floor(now / 1000), pack.timeZone),
    sessions: snapshot.sessions.filter((s) => s.rinkId === rinkId),
    status: snapshot.rinks.find((r) => r.id === rinkId) ?? {
      id: rinkId,
      fetchedAt: null,
      stale: false,
    },
    going,
  };
}

const weekEndMs = (monday: string, zone: string) =>
  weekBounds(monday, zone).end * 1000;

/** Inside the caller's transaction, for each due week with a snapshot and each rink of the pack: stores the part count and upserts the rows. No-op without area or channel. */
export function syncArenaPosts(core: Core, now: number): void {
  const s = spSettings(core.storage.sql);
  const channel = spChannel(core);
  const pack = packOf(s.area);
  if (!pack || !channel) return;
  const zone = serverZone(core);
  for (const monday of dueWeeks(now, s, pack, zone)) {
    const snapshot = spSnapshot(core, pack.id, monday);
    if (!snapshot) continue;
    const at = publishAt(monday, s.postDay, s.postHour, zone);
    if (!snapshot.rinks.some((r) => r.fetchedAt !== null) && now < at + LATE_MS)
      continue;
    const expires = weekEndMs(monday, pack.timeZone);
    for (const rink of pack.rinks) {
      const week = arenaWeekOf(core, pack.id, monday, rink.id, now);
      if (!week) continue;
      const previous = arenaRow(core, pack.id, monday, rink.id);
      const parts = partsFor(week, previous?.parts ?? 1);
      core.storage.sql.exec(
        "INSERT INTO sp_arenas (pack_id, week_start, rink_id, parts) VALUES (?, ?, ?, ?) ON CONFLICT(pack_id, week_start, rink_id) DO UPDATE SET parts = excluded.parts",
        pack.id,
        monday,
        rink.id,
        parts,
      );
      const first = core.storage.sql
        .exec<{ publish_at: number }>(
          "SELECT publish_at FROM posts WHERE id = ?",
          spPostId(monday, rink.id),
        )
        .toArray()[0]?.publish_at;
      for (let part = 1; part <= parts; part++)
        core.storage.sql.exec(
          `INSERT INTO posts (id, kind, channel_id, expires_at, publish_at, next_attempt, module, subject)
           VALUES (?, ?, ?, ?, ?, 0, ?, ?)
           ON CONFLICT(id) DO UPDATE SET channel_id = excluded.channel_id, message_id = NULL, active = 1,
             revision = posts.revision + 1, generation = posts.generation + 1, attempts = 0, next_attempt = 0
           WHERE posts.channel_id <> excluded.channel_id`,
          spPostId(monday, rink.id, part),
          SP_KIND,
          channel,
          expires,
          first ?? Math.max(at, now),
          MODULE,
          monday,
        );
    }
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
    return `${arenaHash(week)}:${arena.going_rev}:${arena.parts}:${day}`;
  },
  edges(core: Core, post: Post): number[] {
    const id = parseSpPostId(post.id);
    const s = spSettings(core.storage.sql);
    if (!id || !s.area) return [];
    const zone = PACKS[s.area].timeZone;
    // Each local midnight, the last of them the week's end.
    return Array.from(
      { length: 7 },
      (_, i) =>
        Temporal.PlainDate.from(addDays(id.monday, i + 1)).toZonedDateTime(zone)
          .epochMilliseconds,
    );
  },
};
