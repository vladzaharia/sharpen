import { runModuleStep } from "../core/delivery";
import type { Core, Post } from "../core/module";
import { moduleOn, modulesOf } from "../core/module-registry";
import { halted } from "../core/platform";
import { cleanupWake, collectRetired, deleteNoted } from "./cleanup";
import {
  interestRevision,
  registerInterest,
  withdrawalWake,
  withdrawInterest,
} from "./interest";
import { followedRinks, packOf, rinkSource } from "./packs/index";
import {
  ALL,
  DI_KIND,
  diWeek,
  LATE_MS,
  spSnapshot,
  spWeek,
  syncArenaPosts,
} from "./posts";
import { dueWeeks, publishAt, pullWeeks, weekStarts } from "./schedule";
import {
  followTimes,
  kindChannel,
  type SpSettings,
  serverZone,
  spSettings,
} from "./settings";
import { addDays, localDate, mondayOf, oldestIceWeek } from "./time";
import {
  kindOf,
  type Pack,
  type PackId,
  SESSION_KINDS,
  type WeekSnapshot,
} from "./types";

const HOUR = 3_600_000;
const SNAPSHOT_LARGE = 1_000_000;
/** A newly followed rink is looked for again this often while its first fetch is awaited, for an hour after the follow changed. */
const COLD_WAKE_MS = 5 * 60_000;
const DISCORD_EPOCH = 1_420_070_400_000;
/** Discord sends an interaction again only within minutes; a stored reply older than this is never read. */
const REPLAY_MS = 15 * 60_000;

/** Pulls the weeks, posts what is due from the stored weeks, removes what is retired and prunes. Each is its own step, so a feed that is down never holds back a stored week. Asks no one until an area and a channel of either kind are set; stored replies are pruned either way. */
export async function stickPuckTick(core: Core): Promise<void> {
  const s = spSettings(core.storage.sql);
  const pack = packOf(s.area);
  const active =
    pack &&
    canPull(core) &&
    SESSION_KINDS.some((kind) => kindChannel(core, kind));
  await Promise.all([
    withdrawInterest(core, active ? pack.id : undefined),
    active ? work(core, s, pack) : undefined,
  ]);
  if (!canPull(core)) return;
  if (pack)
    await runModuleStep(core.storage, "stick-puck", "tick:prune", async () => {
      const current = mondayOf(
        localDate(Math.floor(Date.now() / 1000), pack.timeZone),
      );
      // Who went can be said for seven days, so the players' choices stay one
      // week longer than their own. Then only the public snapshot is left.
      core.storage.sql.exec(
        "DELETE FROM sp_weeks WHERE week_start < ?",
        oldestIceWeek(current),
      );
      for (const table of ["sp_arenas", "sp_going"])
        core.storage.sql.exec(
          `DELETE FROM ${table} WHERE week_start < ?`,
          addDays(current, -7),
        );
    });
  await runModuleStep(core.storage, "stick-puck", "tick:replies", async () => {
    // The replies kept for a repeated delivery: the mutations table has no age, so it comes from the snowflake id.
    core.storage.sql.exec(
      "DELETE FROM mutations WHERE id GLOB 'sp-int:[0-9]*' AND ((CAST(substr(id, 8) AS INTEGER) >> 22) + ?) < ?",
      DISCORD_EPOCH,
      Date.now() - REPLAY_MS,
    );
  });
  await runModuleStep(core.storage, "stick-puck", "tick:clean", async () => {
    collectRetired(core, (post) => retired(core, post));
    await deleteNoted(core);
  });
}

const canPull = (core: Core) =>
  !halted(core.storage.kv) &&
  core.storage.kv.get("module-broken:stick-puck") === undefined &&
  moduleOn(modulesOf(core.storage), "stick-puck");

const retired = (core: Core, post: Post) =>
  (post.kind === DI_KIND ? diWeek : spWeek).render(core, post) === null;

async function work(
  core: Core,
  s: SpSettings,
  pack: Pack<PackId>,
): Promise<void> {
  const sql = core.storage.sql;
  await runModuleStep(core.storage, "stick-puck", "tick:pull", async () => {
    if (!core.rinks) return;
    const now = Date.now();
    const pulled: WeekSnapshot[] = [];
    const rinks = followedRinks(pack, s).map((r) => r.id);
    const interest = core.rinks.serverId
      ? {
          serverId: core.rinks.serverId,
          rinks,
          revision: registerInterest(core, pack.id, rinks),
        }
      : undefined;
    for (const monday of pullWeeks(now, s, pack, serverZone(core))) {
      pulled.push(await core.rinks.feed(pack.id).week(monday, interest));
      const current = spSettings(sql);
      if (
        !canPull(core) ||
        current.area !== pack.id ||
        !SESSION_KINDS.some((kind) => kindChannel(core, kind)) ||
        (interest && interestRevision(core, pack.id) !== interest.revision) ||
        JSON.stringify(followedRinks(pack, current).map((rink) => rink.id)) !==
          JSON.stringify(rinks)
      )
        return;
    }
    core.storage.transactionSync(() => {
      for (const snapshot of pulled) {
        const stored = sql
          .exec<{ version: string }>(
            "SELECT version FROM sp_weeks WHERE pack_id = ? AND week_start = ?",
            pack.id,
            snapshot.from,
          )
          .toArray()[0];
        if (stored?.version === snapshot.version) continue;
        const text = JSON.stringify(snapshot);
        // A stored value is at most 2 MB; the week is still stored, and the log says it is growing.
        if (text.length > SNAPSHOT_LARGE)
          console.warn(
            JSON.stringify({
              event: "rink_snapshot_large",
              pack: pack.id,
              week: snapshot.from,
              bytes: text.length,
            }),
          );
        sql.exec(
          "INSERT INTO sp_weeks (pack_id, week_start, snapshot, version, fetched_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(pack_id, week_start) DO UPDATE SET snapshot = excluded.snapshot, version = excluded.version, fetched_at = excluded.fetched_at",
          pack.id,
          snapshot.from,
          text,
          snapshot.version,
          now,
        );
      }
      // The feed has been told what is followed now; a follow that changed while it was asked stays unsynced.
      if (interest)
        sql.exec(
          "UPDATE sp_settings SET follow_synced_at = ? WHERE follow_changed_at IS NOT NULL AND (follow_synced_at IS NULL OR follow_synced_at < follow_changed_at)",
          now,
        );
    });
  });
  if (!canPull(core)) return;
  await runModuleStep(core.storage, "stick-puck", "tick:post", async () => {
    core.storage.transactionSync(() => syncArenaPosts(core, Date.now()));
  });
}

/** The next whole hour, the next pull and post times, and now while a due week has no rows. */
export function stickPuckWake(core: Core): number[] {
  const s = spSettings(core.storage.sql);
  const pack = packOf(s.area);
  const clean = cleanupWake(core, (post) => retired(core, post));
  if (!pack || !SESSION_KINDS.some((kind) => kindChannel(core, kind))) {
    const times = clean === null ? [] : [clean || Date.now()];
    // A feed still holding this server's follows is told it follows nothing.
    times.push(...withdrawalWake(core));
    return times;
  }
  const now = Date.now();
  const zone = serverZone(core);
  const times = [(Math.floor(now / HOUR) + 1) * HOUR];
  for (const monday of weekStarts(now, pack)) {
    const at = publishAt(monday, s.postDay, s.postHour, zone);
    if (at - HOUR > now) times.push(at - HOUR);
    if (at > now) times.push(at);
  }
  // The current week is pulled as soon as the area and a channel are set, so the settings can offer its names.
  const [current = ""] = weekStarts(now, pack);
  if (
    !core.storage.sql
      .exec(
        "SELECT 1 FROM sp_weeks WHERE pack_id = ? AND week_start = ?",
        pack.id,
        current,
      )
      .toArray().length
  )
    times.push(now);
  const { changedAt, syncedAt } = followTimes(core.storage.sql);
  times.push(...withdrawalWake(core, pack.id));
  for (const monday of dueWeeks(now, s, pack, zone)) {
    const sql = core.storage.sql;
    // Each kind with a channel and a rink listing it has a row for all its rinks once the week was looked at.
    const waiting = SESSION_KINDS.some(
      (kind) =>
        kindChannel(core, kind) &&
        followedRinks(pack, s).some((r) => rinkSource(r, kind)) &&
        !sql
          .exec(
            "SELECT 1 FROM sp_arenas WHERE pack_id = ? AND week_start = ? AND rink_id = ? AND kind = ?",
            pack.id,
            monday,
            ALL,
            kind,
          )
          .toArray().length,
    );
    if (!waiting) continue;
    // A week whose rinks have not loaded waits for the late post time; one never pulled is pulled now.
    const pulled = sql
      .exec(
        "SELECT 1 FROM sp_weeks WHERE pack_id = ? AND week_start = ?",
        pack.id,
        monday,
      )
      .toArray().length;
    const late = publishAt(monday, s.postDay, s.postHour, zone) + LATE_MS;
    // A rink followed a moment ago waits for its first fetch before it posts, so a week with no arena yet is looked at when that window ends.
    const settled = changedAt === null ? 0 : changedAt + LATE_MS;
    times.push(
      Math.max(pulled && late > now ? late : now, pulled ? settled : 0),
    );
  }
  // A follow that just changed tells the feed at once, then looks again every few minutes for a rink the feed has not loaded yet. It reaches no rink site: the feed fetches by its own spacing and caps.
  if (changedAt !== null && now - changedAt < HOUR) {
    if (syncedAt === null || syncedAt < changedAt) times.push(now);
    else if (coldRinks(core, s, pack, now, zone))
      times.push(now + COLD_WAKE_MS);
  }
  if (clean !== null) times.push(clean || now);
  return times;
}

/** Whether a stored due week has a followed rink, with a channel for its kind, that the feed has not loaded. */
function coldRinks(
  core: Core,
  s: SpSettings,
  pack: Pack<PackId>,
  now: number,
  zone: string,
): boolean {
  return dueWeeks(now, s, pack, zone).some((monday) => {
    const snapshot = spSnapshot(core, pack.id, monday);
    return (
      snapshot !== null &&
      SESSION_KINDS.some(
        (kind) =>
          kindChannel(core, kind) &&
          followedRinks(pack, s).some(
            (rink) =>
              rinkSource(rink, kind) &&
              !snapshot.rinks.some(
                (r) =>
                  r.id === rink.id &&
                  kindOf(r) === kind &&
                  r.fetchedAt !== null,
              ),
          ),
      )
    );
  });
}
