import { personCounts, RECORD_MONTHS } from "./discipline-record";
import { ladder } from "./evaluate";
import { ruleValuesOf } from "./penalties";
import { forfeitsOf } from "./playoff";

type Sql = Pick<SqlStorage, "exec">;
type GameRow = Record<string, SqlStorageValue>;

export type ForfeitConsequence = {
  /** What playing an ineligible player costs the first time, by the rulebook's first step. */
  effect: string | null;
  /** The least games a Captain or Alternate is out for a forfeit. */
  games: number | null;
  /** The step the team's next forfeit this season reaches, once it has forfeited before. */
  repeat: {
    ordinal: number;
    effect: string;
    games: number | null;
  } | null;
};

/**
 * What a forfeit costs a Captain or Alternate (`ineligible_ladder`), counted from the team's forfeits this season.
 * Null when the game is not in a season or the rulebook sets no ladder.
 */
export function forfeitConsequence(
  sql: Sql,
  game: GameRow,
): ForfeitConsequence | null {
  if (
    typeof game.team_id !== "string" ||
    typeof game.provider !== "string" ||
    typeof game.league_ref !== "string" ||
    typeof game.season_ref !== "string"
  )
    return null;
  const steps = ruleValuesOf(sql, game.season_ref).ineligible;
  const first = steps?.find((step) => step.occurrence === 1);
  if (!steps || !first) return null;
  const prior = forfeitsOf(
    sql,
    {
      provider: game.provider,
      league_ref: game.league_ref,
      season_ref: game.season_ref,
    },
    game.team_id,
  );
  const next = prior
    ? [...steps]
        .sort((a, b) => a.occurrence - b.occurrence)
        .filter((step) => step.occurrence <= prior + 1)
        .at(-1)
    : undefined;
  const effect = next?.effect;
  return {
    effect: first.effect ?? null,
    games: first.captainGamesMin,
    repeat:
      next && effect && next.occurrence > 1
        ? { ordinal: prior + 1, effect, games: next.captainGamesMin }
        : null,
  };
}

/** A player's three-penalty games and majors in the rolling window, and what their next three-penalty game costs. */
export function disciplineCounts(
  sql: Sql,
  game: GameRow,
  personId: string,
  today: string,
) {
  const counts = personCounts(sql, personId, today);
  if (!counts.threePenalty && !counts.majors) return null;
  const length = ladder(
    counts.threePenalty + 1,
    ruleValuesOf(
      sql,
      typeof game.season_ref === "string" ? game.season_ref : null,
    ),
  );
  return {
    ...counts,
    months: RECORD_MONTHS,
    next: length.minimum === null ? null : length,
  };
}
