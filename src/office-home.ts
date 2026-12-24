import type { Access } from "./core/access";
import type { Core } from "./core/module";
import type { EnabledModules, ModuleId } from "./core/module-registry";
import type { officeAccess } from "./core/office";
import { assignments } from "./core/sections";
import { Profiles } from "./profiles";
import type { Settings } from "./settings";
import { followedRinks, packOf } from "./stick-puck/packs";
import { arenaWeekOf } from "./stick-puck/posts";
import { spSettings } from "./stick-puck/settings";
import { club, kindName, timesOf } from "./stick-puck/times";
import { leagueFeatures } from "./team/league/offer";
import { heldCount } from "./team/league/page";

type OfficeScope = {
  settings: Settings;
  access: Access;
  on: ModuleId[];
  available: EnabledModules;
  allowed: ReturnType<typeof officeAccess>;
};

type ServerSummary = {
  modulesOn: number;
  unavailable: ModuleId[];
  roles: number;
  channels: number;
  teams?: { count: number; held?: number };
  /** An area has not been chosen when rinks is null. */
  ice?: { rinks: number | null };
};

function serverSummary(
  core: Core,
  { settings, access, on, available, allowed }: OfficeScope,
): ServerSummary {
  const { sql } = core.storage;
  const readable = new Set(available.enabledModules);
  let teams: ServerSummary["teams"];
  if (allowed.teams) {
    try {
      teams = {
        count: sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM teams").one()
          .n,
        ...(leagueFeatures(core).page && { held: heldCount(sql) }),
      };
    } catch {
      readable.delete("team");
    }
  }
  let ice: ReturnType<typeof spSettings> | undefined;
  let rinks: number | null = null;
  if (allowed.ice) {
    try {
      const stored = spSettings(sql);
      const pack = packOf(stored.area);
      if (pack) rinks = followedRinks(pack, stored).length;
      ice = stored;
    } catch {
      readable.delete("stick-puck");
    }
  }
  return {
    modulesOn: on.length,
    unavailable: on.filter((id) => !readable.has(id)),
    ...assignments(settings, access, { enabledModules: [...readable] }, ice),
    ...(teams && { teams }),
    ...(ice && { ice: { rinks } }),
  };
}

/** The coming ice times someone of the club has saved. */
function savedIce(core: Core, now: number) {
  const { sql } = core.storage;
  const pack = packOf(spSettings(sql).area);
  if (!pack) return [];
  return sql
    .exec<{ week_start: string; rink_id: string }>(
      "SELECT DISTINCT week_start, rink_id FROM sp_going WHERE pack_id = ? AND week_start >= ?",
      pack.id,
      new Date(now - 7 * 86_400_000).toISOString().slice(0, 10),
    )
    .toArray()
    .flatMap(({ week_start, rink_id }) =>
      (["stick-puck", "drop-in"] as const).flatMap((kind) => {
        const week = arenaWeekOf(core, pack.id, week_start, rink_id, now, kind);
        return (week ? timesOf(week) : [])
          .filter((time) => !time.started && club(time).length)
          .map((time) => ({
            id: time.key,
            at: time.session.startsAt,
            name: kindName(kind),
            rink: week?.rink.name,
          }));
      }),
    )
    .sort((a, b) => a.at - b.at);
}

/** Match Reports: count work by event and people by member with completed
 * work. Neither a reservation nor a ring adjustment is a completion. */
/** Sharpening work that is waiting on somebody. */
function waitingWork(sql: SqlStorage) {
  return sql
    .exec<{
      requests: number;
      failedPanels: number;
    }>(`SELECT (SELECT COUNT(*) FROM requests) AS requests,
        (SELECT COUNT(*) FROM posts WHERE kind = 'panel' AND last_error <> '') AS failedPanels`)
    .one();
}

function sharpeningSummary(sql: SqlStorage, lowRings: number | null) {
  const totals = sql
    .exec<{
      completed: number;
      served: number;
    }>(`SELECT COUNT(*) AS completed, COUNT(DISTINCT m.id) AS served
        FROM events e LEFT JOIN members m ON m.id = e.user_id
        WHERE e.kind = 'completed'`)
    .one();
  return { ...totals, ...waitingWork(sql), lowRings };
}

/** Only what Needs attention counts, without the home's totals. */
export function officeCounts(
  core: Core,
  scope: OfficeScope,
  lowRings: number | null,
) {
  const { allowed } = scope;
  return {
    ...(allowed.server && { server: serverSummary(core, scope) }),
    ...(allowed.sharpening && {
      sharpening: { ...waitingWork(core.storage.sql), lowRings },
    }),
  };
}

/** A synchronous read after any equipment refresh. No names, raw settings,
 * message bodies, player rows or reservation records cross this boundary. */
export function officeSummary(
  core: Core,
  scope: OfficeScope,
  lowRings: number | null,
) {
  const { settings, allowed } = scope;
  if (!allowed.home) return null;
  const { sql } = core.storage;
  let openIce: ReturnType<typeof savedIce> = [];
  if (allowed.server && scope.available.enabledModules.includes("stick-puck")) {
    try {
      openIce = savedIce(core, Date.now());
    } catch {
      // A damaged Ice times module leaves the week without its lane.
    }
  }
  return {
    timeZone: settings.timeZone,
    ...(openIce.length && { openIce }),
    ...(allowed.server && { server: serverSummary(core, scope) }),
    ...(allowed.people && { registered: new Profiles(sql).registeredCount() }),
    ...(allowed.sharpening && {
      sharpening: sharpeningSummary(sql, lowRings),
    }),
  };
}
