import { runModuleStep } from "../core/delivery";
import type { Core, Post } from "../core/module";
import { cleanupWake, collectRetired, deleteNoted } from "./cleanup";
import { followedRinks, packOf, rinkSource } from "./packs/index";
import { DI_KIND, diWeek, spWeek, syncArenaPosts } from "./posts";
import { dueWeeks, publishAt, pullWeeks, weekStarts } from "./schedule";
import {
  kindChannel,
  type SpSettings,
  serverZone,
  spSettings,
} from "./settings";
import { localDate, mondayOf } from "./time";
import {
  type Pack,
  type PackId,
  SESSION_KINDS,
  type WeekSnapshot,
} from "./types";

const HOUR = 3_600_000;
const LATE_MS = 15 * 60_000;
const DISCORD_EPOCH = 1_420_070_400_000;
/** Discord sends an interaction again only within minutes; a stored reply older than this is never read. */
const REPLAY_MS = 15 * 60_000;

/** Pulls the weeks, posts what is due from the stored weeks, removes what is retired and prunes. Each is its own step, so a feed that is down never holds back a stored week. Asks no one until an area and a channel of either kind are set; stored replies are pruned either way. */
export async function stickPuckTick(core: Core): Promise<void> {
  const s = spSettings(core.storage.sql);
  const pack = packOf(s.area);
  if (pack && SESSION_KINDS.some((kind) => kindChannel(core, kind)))
    await work(core, s, pack);
  if (pack)
    await runModuleStep(core.storage, "stick-puck", "tick:prune", async () => {
      const current = mondayOf(
        localDate(Math.floor(Date.now() / 1000), pack.timeZone),
      );
      for (const table of ["sp_weeks", "sp_arenas", "sp_going"])
        core.storage.sql.exec(
          `DELETE FROM ${table} WHERE week_start < ?`,
          current,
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
    for (const monday of pullWeeks(now, s, pack, serverZone(core)))
      pulled.push(await core.rinks.feed(pack.id).week(monday));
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
        sql.exec(
          "INSERT INTO sp_weeks (pack_id, week_start, snapshot, version, fetched_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(pack_id, week_start) DO UPDATE SET snapshot = excluded.snapshot, version = excluded.version, fetched_at = excluded.fetched_at",
          pack.id,
          snapshot.from,
          JSON.stringify(snapshot),
          snapshot.version,
          now,
        );
      }
    });
  });
  await runModuleStep(core.storage, "stick-puck", "tick:post", async () => {
    core.storage.transactionSync(() => syncArenaPosts(core, Date.now()));
  });
}

/** The next whole hour, the next pull and post times, and now while a due week has no rows. */
export function stickPuckWake(core: Core): number[] {
  const s = spSettings(core.storage.sql);
  const pack = packOf(s.area);
  const clean = cleanupWake(core, (post) => retired(core, post));
  if (!pack || !SESSION_KINDS.some((kind) => kindChannel(core, kind)))
    return clean === null ? [] : [clean || Date.now()];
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
  for (const monday of dueWeeks(now, s, pack, zone)) {
    const sql = core.storage.sql;
    // Each kind with a channel and a rink listing it has a row per arena once posted.
    const waiting = SESSION_KINDS.some(
      (kind) =>
        kindChannel(core, kind) &&
        followedRinks(pack, s).some((r) => rinkSource(r, kind)) &&
        !sql
          .exec<{ n: number }>(
            "SELECT COUNT(*) AS n FROM sp_arenas WHERE pack_id = ? AND week_start = ? AND kind = ?",
            pack.id,
            monday,
            kind,
          )
          .one().n,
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
    times.push(pulled && late > now ? late : now);
  }
  if (clean !== null) times.push(clean || now);
  return times;
}
