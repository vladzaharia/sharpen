/**
 * What the settings index states beside a page, read with the settings for
 * managers and administrators. Each is one bounded query.
 */

import type { Settings } from "./settings";
import type { Attempt } from "./sync-history";
import { serverDefault } from "./team/defaults";
import { sourceOf } from "./team/league/sources";
import { rulebooksOn } from "./team/rules/books/team";

/** The server's league and how many teams are linked to one. */
function leagueFact(sql: SqlStorage, settings: Settings) {
  return {
    off: settings.team.fetchScope === "off",
    name: sourceOf(serverDefault(sql, "league").choice)?.name ?? null,
    linked: sql
      .exec<{ count: number }>(
        `SELECT COUNT(*) AS count FROM teams t
         JOIN team_league_sources s ON s.team_id = t.id
         WHERE t.archived_at IS NULL AND EXISTS (
           SELECT 1 FROM available_league_links l
           WHERE l.team_id = t.id AND l.provider = s.source)`,
      )
      .one().count,
  };
}

/** The newest sync that failed and has not run well since; rink schedules are kept elsewhere. */
function failedSync(storage: DurableObjectStorage, teams: boolean) {
  const members = storage.kv.get<Attempt[]>("member-history")?.[0];
  const discord =
    members?.outcome === "Failed" ? { name: "Discord", at: members.at } : null;
  const row = teams
    ? storage.sql
        .exec<{ name: string | null; at: number }>(
          // The log is pruned as it is written, so both passes are small.
          `SELECT t.name, g.at FROM league_sync_log g
           LEFT JOIN teams t ON t.id = g.team_id
           WHERE g.id IN (SELECT MAX(id) FROM league_sync_log GROUP BY team_id, kind)
             AND g.kind NOT IN ('logo', 'preview', 'season-probe')
             AND g.outcome NOT IN ('applied', 'retry', 'skipped')
             AND (g.team_id IS NULL OR (t.id IS NOT NULL AND t.archived_at IS NULL))
           ORDER BY g.at DESC, g.id DESC LIMIT 1`,
        )
        .toArray()[0]
    : undefined;
  const league = row ? { name: row.name ?? "League", at: row.at * 1000 } : null;
  if (!league || !discord) return league ?? discord;
  return league.at > discord.at ? league : discord;
}

/** The teams given Hone+, and whether each has it on. */
function plusTeams(sql: SqlStorage) {
  return sql
    .exec<{ id: string; name: string; on: number }>(
      `SELECT t.id, t.name, h.plus_enabled AS "on" FROM team_hone h
       JOIN teams t ON t.id = h.team_id
       WHERE h.plus_granted = 1 AND t.archived_at IS NULL
       ORDER BY t.name COLLATE NOCASE`,
    )
    .toArray()
    .map((team) => ({ id: team.id, name: team.name, on: !!team.on }));
}

export function settingsFacts(
  storage: DurableObjectStorage,
  settings: Settings,
  teams: boolean,
  administrator: boolean,
) {
  // Team tables are read only while the module answers; a broken one has none.
  return {
    league: teams ? leagueFact(storage.sql, settings) : undefined,
    failedSync: failedSync(storage, teams),
    rulebooks: teams ? rulebooksOn(storage.sql).length : undefined,
    plusTeams: administrator && teams ? plusTeams(storage.sql) : [],
  };
}
