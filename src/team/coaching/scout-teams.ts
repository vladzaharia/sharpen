import { ACTIVE_FROM, activeWhere } from "../league/active";
import { leagueSource, type SourceLink } from "../league/source";
import { lineupSettings } from "../smartmatch/method";
import { type OpponentKey, opponentKey } from "./signals";

type Sql = Pick<SqlStorage, "exec">;
type Switches = { LEAGUE_SOURCES_OFF?: string };
export type ScoutTeam = { id: string; name: string };
export type ScoutLink = SourceLink & {
  ownRef: string;
  confirmed: number;
  version: number;
  zone: string;
};

type Season = Omit<ScoutLink, "leagueTeamRef">;
type Opponent = ScoutTeam & { link?: ScoutLink };

export function leagueId(
  { provider, leagueRef, seasonRef }: Season,
  ref: string,
) {
  return JSON.stringify([provider, leagueRef, seasonRef, ref]);
}

const competitive = `archived_at IS NULL AND kind IN ('game','playoff')
  AND status IN ('scheduled','final') AND trim(opponent)<>''`;

// Only the requesting team's own games and public teams in its linked seasons.
// Never turn a client-supplied reference into a league request by parsing it.
export function scoutOptions(sql: Sql, teamId: string, env?: Switches) {
  const rivals = new Map<string, Opponent>();
  if (
    !teamId ||
    !lineupSettings(sql, teamId).honePlusEnabled ||
    !sql
      .exec("SELECT 1 FROM teams WHERE id=? AND archived_at IS NULL", teamId)
      .toArray().length
  )
    return rivals;
  for (const season of sql.exec<Season>(
    `SELECT l.team_id teamId,l.provider,l.league_ref leagueRef,l.season_ref seasonRef,
       l.league_team_ref ownRef,l.confirmed_at confirmed,s.zone,coalesce(se.removal_version,0) version
     FROM ${ACTIVE_FROM} LEFT JOIN league_seasons se ON se.provider=l.provider
       AND se.league_ref=l.league_ref AND se.season_ref=l.season_ref
     WHERE ${activeWhere(env)} AND l.team_id=? AND se.archived_at IS NULL AND se.state IS NOT 'archived'`,
    teamId,
  )) {
    const source = leagueSource(season.provider);
    if (
      source?.terms.basis !== "public-pages" ||
      !("fixed" in source.hosts) ||
      !source.league?.refs.includes(season.leagueRef) ||
      !season.seasonRef ||
      !season.ownRef ||
      !source.scopes.schedule?.includes("teamIds") ||
      !source.scopes.schedule.includes("results")
    )
      continue;
    const args = [season.provider, season.leagueRef, season.seasonRef];
    for (const { ref, name } of sql.exec<{ ref: string; name: string }>(
      `SELECT league_team_ref ref,name,0 priority,seen_at seen FROM league_teams WHERE provider=?1 AND league_ref=?2 AND season_ref=?3
       UNION ALL SELECT opponent_ref ref,opponent name,1 priority,starts_at seen FROM games
       WHERE team_id=?4 AND provider=?1 AND league_ref=?2 AND season_ref=?3
       AND opponent_ref IS NOT NULL AND opponent_team_id IS NOT ?4 AND ${competitive} ORDER BY ref,priority,seen DESC,name`,
      ...args,
      teamId,
    )) {
      if (!ref.trim() || ref === season.ownRef || !name.trim()) continue;
      const id = leagueId(season, ref);
      if (!rivals.has(id))
        rivals.set(id, {
          id,
          name: name.trim(),
          link: { ...season, leagueTeamRef: ref },
        });
    }
  }
  // A local name or club is usable for existing evidence, never as a public lookup.
  for (const row of sql.exec<OpponentKey>(
    `SELECT provider,league_ref,season_ref,opponent_ref,opponent_team_id,opponent FROM games
     WHERE team_id=?1 AND opponent_team_id IS NOT ?1 AND provider IS NULL AND ${competitive}
     ORDER BY starts_at DESC,id`,
    teamId,
  )) {
    const id = opponentKey(row);
    if (id && !rivals.has(id))
      rivals.set(id, { id, name: row.opponent.trim() });
  }
  return rivals;
}

export function scoutTeams(
  sql: Sql,
  teamId: string,
  env?: Switches,
): ScoutTeam[] {
  return [...scoutOptions(sql, teamId, env).values()]
    .map(({ id, name }) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}
