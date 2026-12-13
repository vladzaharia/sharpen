import type { Core } from "../../core/module";
import { serverDefault } from "../defaults";
import { seasonName } from "../season-label";
import { fetchChoiceOpen } from "./active";
import { directoryData } from "./directory";
import type { LinkFailure } from "./provider";
import { LEAGUE_SOURCES, sourceOf, sourceOff } from "./sources";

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
  inherited: boolean;
  /** The league team the latest link names, when the team has a link. */
  linked: string | null;
};
export type LeagueSourceView = {
  serverDefault: ReturnType<typeof serverDefault>;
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
    .exec<{
      id: string;
      name: string;
      linked: string | null;
      source: string;
      inherited: number;
    }>(
      `SELECT t.id, t.name, coalesce(s.source,'none') AS source, coalesce(s.inherited,1) AS inherited,
         (SELECT x.name FROM available_league_links l JOIN league_teams x
            ON x.provider = l.provider AND x.league_ref = l.league_ref AND x.season_ref = l.season_ref AND x.league_team_ref = l.league_team_ref
          WHERE l.team_id = t.id AND l.provider=s.source ORDER BY l.confirmed_at DESC LIMIT 1) AS linked
       FROM teams t LEFT JOIN team_league_sources s ON s.team_id=t.id WHERE t.archived_at IS NULL ORDER BY t.name COLLATE NOCASE`,
    )
    .toArray()
    .map((team) => ({
      ...team,
      inherited: !!team.inherited,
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
    serverDefault: serverDefault(sql, "league"),
    sources: offered.map((source) => ({ id: source.id, name: source.name })),
    linkSource,
    links,
    teams,
    scoped,
  } satisfies LeagueSourceView;
}

/** The same directory is read when opening Add team and inside the save transaction. */
export function leagueTeamOptions(core: Pick<Core, "storage" | "env">) {
  const sql = core.storage.sql;
  const { choice } = serverDefault(sql, "league");
  const source = sourceOf(choice);
  if (
    !source ||
    !("fixed" in source.hosts) ||
    sourceOff(core.env ?? {}, choice)
  )
    return null;
  const teams = sql
    .exec<{
      name: string;
      manual: string;
      first_game_at: number | null;
      source_name: string;
      seasonRef: string;
      leagueTeamRef: string;
      division: string;
    }>(
      `
    SELECT t.name, COALESCE(s.name,'') AS manual, COALESCE(s.source_name,'') AS source_name, s.first_game_at, t.season_ref AS seasonRef, t.league_team_ref AS leagueTeamRef,t.division
    FROM league_teams t LEFT JOIN league_seasons s USING(provider,league_ref,season_ref)
    WHERE t.provider=? AND t.league_ref=? AND s.removed_at IS NULL AND coalesce(s.state,'')<>'archived' AND trim(t.name)<>''
      AND NOT EXISTS(SELECT 1 FROM available_league_links l WHERE l.provider=t.provider AND l.league_ref=t.league_ref AND l.season_ref=t.season_ref AND l.league_team_ref=t.league_team_ref)
      AND NOT EXISTS(SELECT 1 FROM teams WHERE archived_at IS NULL AND name=t.name COLLATE NOCASE)
    ORDER BY t.name COLLATE NOCASE,s.first_game_at DESC,t.seen_at DESC`,
      choice,
      source.league?.refs[0] ?? "",
    )
    .toArray()
    .map(({ manual, source_name, first_game_at, ...team }) => ({
      ...team,
      season: seasonName({
        name: manual,
        source_name,
        first_game_at,
        provider: choice,
        season_ref: team.seasonRef,
      }),
    }));
  const known = new Set(teams.map((team) => team.leagueTeamRef));
  const seasons = new Map(
    sql
      .exec<{
        season_ref: string;
        name: string;
        source_name: string;
        first_game_at: number | null;
        removed_at: number | null;
      }>(
        "SELECT season_ref,name,source_name,first_game_at,removed_at FROM league_seasons WHERE provider=? AND league_ref=?",
        choice,
        source.league?.refs[0] ?? "",
      )
      .toArray()
      .map((row) => [
        row.season_ref,
        row.removed_at === null
          ? seasonName({ ...row, provider: choice })
          : null,
      ]),
  );
  const used = new Set(
    sql
      .exec<{ name: string }>(
        "SELECT name FROM teams WHERE archived_at IS NULL",
      )
      .toArray()
      .map((t) => t.name.toLowerCase()),
  );
  for (const row of sql.exec<{ ref: string }>(
    "SELECT league_team_ref AS ref FROM available_league_links WHERE provider=?",
    choice,
  ))
    known.add(row.ref);
  for (const item of directoryData(core, choice).teams ?? []) {
    const label = seasons.get(item.seasonRef);
    if (
      label !== null &&
      !known.has(item.leagueTeamRef) &&
      !used.has(item.name.toLowerCase())
    )
      teams.push({
        ...item,
        season:
          label ??
          (item.seasonRef
            ? seasonName({
                name: "",
                first_game_at: null,
                season_ref: item.seasonRef,
                provider: choice,
              })
            : ""),
        division: "",
      });
  }
  teams.sort((a, b) => a.name.localeCompare(b.name));
  return {
    name: source.name,
    teams: teams.map((t) => ({
      ...t,
      key: JSON.stringify([choice, t.seasonRef, t.leagueTeamRef]),
    })),
  };
}
