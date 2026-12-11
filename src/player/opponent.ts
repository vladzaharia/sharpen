import { divisionSkaters } from "../team/league/division";
import { opponentDivision } from "../team/opponent-division";
import type { PlayerCtx } from "./games";
import type { OpponentLine, PlayerGame } from "./views";

/** A skater needs this many games for a published line to be shown. */
const MIN_GAMES = 3;
const MOST_LINES = 10;

type LeagueGame = {
  provider?: string | null;
  league_ref?: string | null;
  season_ref?: string | null;
  opponent_ref?: string | null;
  opponent: string;
};

/**
 * The opponent's published skater lines from the weekly division read, for a game linked to the league. Our own players
 * (anyone linked to a league player) are left out. Null when the game has no league link, the opponent has no rows or
 * nothing qualifies.
 */
export function opponentLines(
  ctx: PlayerCtx,
  game: LeagueGame,
): PlayerGame["opponent"] {
  const found = opponentDivision(ctx.sql, game);
  if (!found) return null;
  const { season } = found;
  const ours = new Set(
    ctx.sql
      .exec<{ player_ref: string }>(
        "SELECT player_ref FROM player_league_links WHERE provider = ? AND league_ref = ?",
        season.provider,
        season.leagueRef,
      )
      .toArray()
      .map((r) => r.player_ref),
  );
  const skaters: OpponentLine[] = divisionSkaters(
    ctx.sql,
    season,
    found.division,
    found.opponentRef,
  )
    .filter((s) => s.games >= MIN_GAMES && !ours.has(s.playerRef))
    .sort(
      (a, b) =>
        b.points - a.points ||
        b.goals - a.goals ||
        a.name.localeCompare(b.name),
    )
    .slice(0, MOST_LINES)
    .map((s) => ({
      name: s.name,
      games: s.games,
      goals: s.goals,
      assists: s.assists,
      points: s.points,
    }));
  return skaters.length ? { name: game.opponent, skaters } : null;
}
