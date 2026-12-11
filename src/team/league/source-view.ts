import type { Core } from "../../core/module";
import { fetchChoiceOpen, teamSource } from "./active";
import type { LinkFailure } from "./provider";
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
  /** The source that reads a link a person supplies, when this reader may choose it or a team already uses it. */
  linkSource: LeagueSourceChoice | null;
  /** Each team's calendar link host, zone and why its last read failed; present only for a server administrator on a server that uses links. */
  links:
    | {
        teamId: string;
        host: string;
        zone: string;
        failure: LinkFailure | null;
      }[]
    | null;
  /** Some team uses a source that can be read in two scopes: only then does the Fetch row choose anything. */
  scoped: boolean;
};

export function leagueSourceView(
  core: Pick<Core, "storage" | "env">,
  links: LeagueSourceView["links"] = null,
) {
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
  const scoped = fetchChoiceOpen(core);
  const perLink = Object.values(LEAGUE_SOURCES).find(
    (source) => "perLink" in source.hosts && !sourceOff(env, source.id),
  );
  const linkSource =
    perLink && (links || teams.some((team) => team.source === perLink.id))
      ? { id: perLink.id, name: perLink.name }
      : null;
  return {
    sources: offered.map((source) => ({ id: source.id, name: source.name })),
    linkSource,
    links,
    teams,
    scoped,
  } satisfies LeagueSourceView;
}
