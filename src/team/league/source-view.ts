import type { Core } from "../../core/module";
import { teamSource } from "./active";
import { LEAGUE_SOURCES, sourceOff } from "./sources";

/**
 * What the settings and setup pages need to choose a team's league source (design section 4): the sources a manager
 * may pick, each team's choice and the league team it is linked to, and whether the Fetch row has a choice to make.
 */
export type LeagueSourceChoice = { id: string; name: string };
export type LeagueSourceTeam = {
  id: string;
  name: string;
  /** A source id, or `none`. */
  source: string;
  /** The league team the latest link names, when the team has a link. */
  linked: string | null;
};
export type LeagueSourceView = {
  sources: LeagueSourceChoice[];
  teams: LeagueSourceTeam[];
  /** Some team uses a source that can be read in two scopes: only then does the Fetch row choose anything. */
  scoped: boolean;
};

export function leagueSourceView(core: Pick<Core, "storage" | "env">) {
  const sql = core.storage.sql;
  const env = core.env ?? {};
  // A source that reads a link a person supplies is for server administrators and has no place here.
  const offered = Object.values(LEAGUE_SOURCES).filter(
    (source) => "fixed" in source.hosts && !sourceOff(env, source.id),
  );
  const teams = sql
    .exec<{ id: string; name: string; linked: string | null }>(
      `SELECT t.id, t.name,
         (SELECT x.name FROM team_league_links l JOIN league_teams x
            ON x.provider = l.provider AND x.league_ref = l.league_ref AND x.season_ref = l.season_ref AND x.league_team_ref = l.league_team_ref
          WHERE l.team_id = t.id ORDER BY l.confirmed_at DESC LIMIT 1) AS linked
       FROM teams t WHERE t.archived_at IS NULL ORDER BY t.name COLLATE NOCASE`,
    )
    .toArray()
    .map((team) => ({
      ...team,
      source: teamSource(sql, team.id) ?? "none",
    }));
  const scoped = teams.some((team) => {
    const source = LEAGUE_SOURCES[team.source as keyof typeof LEAGUE_SOURCES];
    return (
      !!source &&
      !sourceOff(env, team.source) &&
      !!source.scopes.schedule &&
      !!source.scopes.full
    );
  });
  return {
    sources: offered.map((source) => ({ id: source.id, name: source.name })),
    teams,
    scoped,
  } satisfies LeagueSourceView;
}
