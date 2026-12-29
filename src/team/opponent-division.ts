import type { DivisionSeason } from "./league/division";

type Sql = Pick<SqlStorage, "exec">;

/** The league season, division and league team of a game's opponent; null when the game is not linked to the league or the opponent has no division. */
export function opponentDivision(
  sql: Sql,
  game: Record<string, unknown>,
): { season: DivisionSeason; division: string; opponentRef: string } | null {
  const { provider, league_ref, season_ref, opponent_ref } = game;
  if (
    typeof provider !== "string" ||
    typeof league_ref !== "string" ||
    typeof season_ref !== "string" ||
    typeof opponent_ref !== "string" ||
    !provider ||
    !league_ref ||
    !season_ref ||
    !opponent_ref
  )
    return null;
  const division = sql
    .exec<{ division: string | null }>(
      "SELECT division FROM league_teams WHERE provider = ? AND league_ref = ? AND season_ref = ? AND league_team_ref = ?",
      provider,
      league_ref,
      season_ref,
      opponent_ref,
    )
    .toArray()[0]?.division;
  return division
    ? {
        season: { provider, leagueRef: league_ref, seasonRef: season_ref },
        division,
        opponentRef: opponent_ref,
      }
    : null;
}

/** The same for an opponent as `resolvedOpponent` names it; a club or a bare name has none. */
export function resolvedDivision(sql: Sql, opponent: string) {
  const [provider, league_ref, season_ref, opponent_ref] = opponent
    ? (JSON.parse(opponent) as string[])
    : [];
  return opponentDivision(sql, {
    provider,
    league_ref,
    season_ref,
    opponent_ref,
  });
}
