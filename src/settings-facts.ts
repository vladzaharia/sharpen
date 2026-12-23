/**
 * What the settings index states beside a page, read with the settings for
 * managers and administrators. Each is one bounded query.
 */

import type { Settings } from "./settings";
import { serverDefault } from "./team/defaults";
import { sourceOf } from "./team/league/sources";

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

export function settingsFacts(sql: SqlStorage, settings: Settings) {
  return { league: leagueFact(sql, settings) };
}
