import { personCounts, RECORD_MONTHS, windowStart } from "./discipline-record";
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
  const steps = ruleValuesOf(sql, game).ineligible;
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
  const rules = ruleValuesOf(sql, game);
  // The record is visible even when the league has not defined how its window is counted.
  const next =
    rules.windowMonths === null || !rules.ladder
      ? null
      : nextThreePenalty(sql, personId, today, rules);
  return {
    ...counts,
    months: RECORD_MONTHS,
    next,
  };
}

function nextThreePenalty(
  sql: Sql,
  personId: string,
  today: string,
  rules: ReturnType<typeof ruleValuesOf>,
) {
  if (rules.windowMonths === null) return null;
  const from = windowStart(today, rules.windowMonths);
  const events = sql
    .exec<{
      team_id: string;
      provider: string | null;
      league_ref: string | null;
      season_ref: string | null;
      local_date: string;
      league_decides: number;
    }>(
      `SELECT e.team_id,g.provider,g.league_ref,g.season_ref,e.local_date,e.league_decides FROM discipline_events e JOIN games g ON g.id=e.game_id
     WHERE e.person_id=? AND e.kind='three-penalty' AND e.warning IS NOT 'withdrawn' AND e.local_date BETWEEN ? AND ?`,
      personId,
      from,
      today,
    )
    .toArray()
    .filter((event) => ruleValuesOf(sql, event).scope === rules.scope);
  if (events.some((event) => event.league_decides)) return null;
  const length = ladder(events.length + 1, rules);
  return length.minimum === null && !length.openEnded ? null : length;
}
