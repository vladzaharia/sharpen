import type { ANSWER_WORDS } from "../../../src/copy";
import { answerWord } from "../../../src/core/answers";
import { dayLabel } from "../../../src/core/game-clock";

/** A player's next game and this season's lines, from their row. A row read
 * without them says nothing. */
export function playerFacts(
  row: {
    next?: {
      startsAt: number;
      opponent: string;
      answer: keyof typeof ANSWER_WORDS | null;
      asked: boolean;
    } | null;
    stats?: { games: number; goals: number; assists: number } | null;
  },
  timeZone: string,
): [string, string][] {
  const { next, stats } = row;
  const facts: [string, string][] = [];
  if (next) {
    const day = dayLabel(next.startsAt, Date.now() / 1000, timeZone);
    const reply = !next.asked ? "Not asked" : answerWord(next.answer);
    facts.push(["Next game", `${next.opponent}, ${day} · ${reply}`]);
  }
  if (stats)
    facts.push(
      ["Games this season", String(stats.games)],
      ["Goals", String(stats.goals)],
      ["Assists", String(stats.assists)],
    );
  return facts;
}
