import type { Access } from "./core/access";
import type { Core } from "./core/module";
import type { EnabledModules, ModuleId } from "./core/module-registry";
import type { officeAccess } from "./core/office";
import { valueAt, viewableFields } from "./core/sections";
import { Profiles } from "./profiles";
import type { Settings } from "./settings";
import { followedRinks, packOf } from "./stick-puck/packs";
import { spSettings } from "./stick-puck/settings";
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

/** Count explicit server assignments once. A fallback or a team's own
 * channel is not another server setting. Ice times has a separate store. */
function assignments(
  settings: Settings,
  access: Access,
  available: EnabledModules,
  ice?: ReturnType<typeof spSettings>,
) {
  const roles = new Set<string>();
  const channels = new Set<string>();
  for (const { field } of viewableFields(access, available)) {
    if (!field.slot) continue;
    const value = field.path
      ? valueAt(settings, field.path)
      : valueAt(ice, field.id);
    const ids = field.kind === "channel" ? channels : roles;
    for (const id of Array.isArray(value) ? value : [value]) {
      if (typeof id === "string" && id) ids.add(id);
    }
  }
  return { roles: roles.size, channels: channels.size };
}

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

/** Match Reports: count work by event and people by member with completed
 * work. Neither a reservation nor a ring adjustment is a completion. */
function sharpeningSummary(sql: SqlStorage, lowRings: number | null) {
  const totals = sql
    .exec<{
      completed: number;
      served: number;
      requests: number;
      failedPanels: number;
    }>(`SELECT COUNT(*) AS completed, COUNT(DISTINCT m.id) AS served,
        (SELECT COUNT(*) FROM requests) AS requests,
        (SELECT COUNT(*) FROM posts WHERE kind = 'panel' AND last_error <> '') AS failedPanels
        FROM events e LEFT JOIN members m ON m.id = e.user_id
        WHERE e.kind = 'completed'`)
    .one();
  return { ...totals, lowRings };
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
  return {
    timeZone: settings.timeZone,
    ...(allowed.server && { server: serverSummary(core, scope) }),
    ...(allowed.people && { registered: new Profiles(sql).registeredCount() }),
    ...(allowed.sharpening && {
      sharpening: sharpeningSummary(sql, lowRings),
    }),
  };
}
