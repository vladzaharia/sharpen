import type { Core } from "../../core/module";
import { readsTwoScopes, teamOffers } from "./offer";
import { leagueSources, type SourceLink } from "./source";
import { DEFAULT_ZONE, sourceOf, sourceOff } from "./sources";

/**
 * A team's league sources (design 3.1): one row in `team_league_sources`, `none` or no row for a team with no source.
 * A link is active when it joins its team's source row with the same provider, that source is registered and not in
 * `LEAGUE_SOURCES_OFF`, the season hasn't been deleted and the link has no conflict. Every engine path reads links through this; `sync`
 * is not part of it.
 */

type Off = { LEAGUE_SOURCES_OFF?: string };

/** The source ids work may be done for: registered runtimes not switched off. */
export const activeSources = (env?: Off): string[] =>
  leagueSources()
    .map((source) => source.id as string)
    .filter((id) => !sourceOff(env ?? {}, id));

/** The active links as a FROM clause: the link is `l`, its team's source row `s`. It ends in an ON, so a join to another table appends `AND` conditions. */
export const ACTIVE_FROM =
  "available_league_links l JOIN team_league_sources s ON s.team_id = l.team_id AND s.source = l.provider";

export function seasonRemoved(
  sql: Pick<SqlStorage, "exec">,
  provider: string,
  league: string,
  season: string,
) {
  return (
    sql
      .exec(
        "SELECT 1 FROM league_seasons WHERE provider = ? AND league_ref = ? AND season_ref = ? AND removed_at IS NOT NULL",
        provider,
        league,
        season,
      )
      .toArray().length > 0
  );
}

/** The source half of `activeWhere`: the team's source is the link's, registered and on. For a read that must also see a link in conflict. */
export const sourceWhere = (env?: Off) =>
  `s.source <> 'none' AND s.source IN (${
    activeSources(env)
      .map((id) => `'${id}'`)
      .join(",") || "NULL"
  })`;

/** The WHERE condition of `ACTIVE_FROM`. The ids are registered literals, never input. A league run reads it without `env`: a run only happens while its source is on. */
export const activeWhere = (env?: Off) =>
  `l.conflict IS NULL AND ${sourceWhere(env)}`;

export type ActiveLink = {
  team_id: string;
  provider: string;
  league_ref: string;
  season_ref: string;
  league_team_ref: string;
  confirmed_at: number;
  sync: "auto" | "manual";
};

/** The active links of one team, or of every team, oldest season first. */
export function activeLinks(
  core: Pick<Core, "storage" | "env">,
  teamId?: string,
): ActiveLink[] {
  return core.storage.sql
    .exec<ActiveLink>(
      `SELECT l.team_id, l.provider, l.league_ref, l.season_ref, l.league_team_ref, l.confirmed_at, l.sync FROM ${ACTIVE_FROM} WHERE ${activeWhere(core.env)}${teamId ? " AND l.team_id = ?" : ""} ORDER BY CAST(l.season_ref AS INTEGER), l.season_ref`,
      ...(teamId ? [teamId] : []),
    )
    .toArray();
}

/** One link per automatically synced league for work shared across teams. */
export function autoLeagues(core: Pick<Core, "storage" | "env">): SourceLink[] {
  return core.storage.sql
    .exec<SourceLink>(
      `SELECT l.provider, l.league_ref AS leagueRef, MIN(l.team_id) AS teamId, MAX(l.season_ref) AS seasonRef, '' AS leagueTeamRef
       FROM ${ACTIVE_FROM} WHERE ${activeWhere(core.env)} AND l.sync = 'auto' GROUP BY l.provider, l.league_ref`,
    )
    .toArray();
}

/** The source a team stores: a source id, `none`, or null when it has no row (None as well). */
export function teamSource(
  sql: Pick<SqlStorage, "exec">,
  teamId: string,
): string | null {
  return (
    sql
      .exec<{ source: string }>(
        "SELECT source FROM team_league_sources WHERE team_id = ?",
        teamId,
      )
      .toArray()[0]?.source ?? null
  );
}

/** Whether the team has a league source that is registered and on, whichever it is. */
export function leagueLinked(
  sql: Pick<SqlStorage, "exec">,
  teamId: string,
  env?: Off,
): boolean {
  return teamOffers({ storage: { sql }, env }, teamId).has(teamId);
}

/** The zone a team's league times are read in: its source row's zone when that is the link's source, else the source's own, else the default. */
export function teamZone(
  sql: Pick<SqlStorage, "exec">,
  teamId: string | null | undefined,
  provider: string,
): string {
  const stored = teamId
    ? sql
        .exec<{ zone: string }>(
          "SELECT zone FROM team_league_sources WHERE team_id = ? AND source = ?",
          teamId,
          provider,
        )
        .toArray()[0]?.zone
    : undefined;
  return stored ?? sourceOf(provider)?.zone ?? DEFAULT_ZONE;
}

/**
 * Whether the Fetch choice means anything: some active team follows a source that can be read in two scopes.
 * The settings save, the scope the league jobs use and the dashboard's Fetch row all ask this one function.
 */
export function fetchChoiceOpen(core: Pick<Core, "storage" | "env">): boolean {
  return [...teamOffers(core).values()].some(readsTwoScopes);
}
