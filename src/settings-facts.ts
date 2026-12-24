/**
 * What the settings index states beside a page, read with the settings for
 * managers and administrators. Each is one bounded query.
 */

import type { Settings } from "./settings";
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
    rulebooks: teams ? rulebooksOn(storage.sql).length : undefined,
    plusTeams: administrator && teams ? plusTeams(storage.sql) : [],
  };
}
