import { DECIDED_IN_WORDS } from "../../../src/copy";
import type { PlayerGameRow } from "../player/api";
import { isPractice, scoreOf } from "../player/next/words";

type Outcome = "won" | "lost" | "overtime" | "tied";
/** The most the server reads at once. A longer season is not all there. */
export const READ_AT_ONCE = 60;
/** As many bars as a phone has room for. */
const BARS = 11;

/** How a game counts for the team, or null when nothing says it. */
export function outcomeOf(game: PlayerGameRow): Outcome | null {
  const { result } = game;
  const mine = result?.goalsFor;
  const theirs = result?.goalsAgainst;
  // A game for another team stands in that team's record.
  if (isPractice(game) || game.guest || mine == null || theirs == null)
    return null;
  if (mine === theirs) return "tied";
  if (mine > theirs) return "won";
  return result?.decidedIn && result.decidedIn !== "REG" ? "overtime" : "lost";
}

/** The digits of a season, "7–3–1", and the same in words. */
export function recordOf(games: PlayerGameRow[]) {
  const count = { won: 0, lost: 0, overtime: 0, tied: 0 };
  for (const game of games) {
    const outcome = outcomeOf(game);
    if (outcome) count[outcome]++;
  }
  const { won, lost, overtime, tied } = count;
  if (!(won + lost + overtime + tied)) return null;
  return {
    digits: [
      won,
      lost,
      ...(tied ? [tied] : []),
      ...(overtime ? [overtime] : []),
    ].join("–"),
    words: [
      `Won ${won}`,
      `lost ${lost}`,
      ...(tied ? [`tied ${tied}`] : []),
      ...(overtime ? [`lost ${overtime} ${DECIDED_IN_WORDS.OT}`] : []),
    ].join(", "),
  };
}

/** What the last games have in common, newest first. One alone is no run. */
export function runWords(games: PlayerGameRow[]) {
  const outcomes = games.flatMap((game) => {
    const outcome = outcomeOf(game);
    return outcome ? [outcome === "overtime" ? "lost" : outcome] : [];
  });
  const end = outcomes.findIndex((outcome) => outcome !== outcomes[0]);
  const run = end < 0 ? outcomes.length : end;
  const [last] = outcomes;
  if (!last || run < 2) return null;
  const word = { won: "Won", lost: "Lost", tied: "Tied" }[last];
  return `${word} ${run} in a row`;
}

/** The last games in their order, each with the goals between the two. */
export function marginsOf(games: PlayerGameRow[]) {
  const bars = games
    .flatMap((game) => {
      const score = scoreOf(game);
      return score && outcomeOf(game)
        ? [{ game, margin: score.home - score.away }]
        : [];
    })
    .slice(0, BARS)
    .reverse();
  const margins = bars.map(({ margin }) => margin);
  return {
    bars,
    above: Math.max(1, ...margins),
    below: Math.max(1, ...margins.map((margin) => -margin)),
  };
}
