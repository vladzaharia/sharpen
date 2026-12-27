import { Group, Plate } from "../../../packages/ui/src";
import { ordinal } from "../../../src/copy";
import { Crest } from "../../brand";
import { assistWords, type GoalStep, goalSteps } from "../player/game/goals";
import { GameScore, sides } from "./game-face";
import type { OpenGame } from "./games-list";

const periodOf = (goal: GoalStep) =>
  goal.overtime
    ? "Overtime"
    : goal.period
      ? `${ordinal(goal.period)} period`
      : "Other goals";

/** The score, then every goal under its period: when, who, and from whom. */
export function GameGoals({ data, now }: { data: OpenGame; now: number }) {
  const { them } = sides(data);
  const periods = new Map<string, GoalStep[]>();
  for (const goal of goalSteps(data.resultInfo)) {
    const name = periodOf(goal);
    periods.set(name, [...(periods.get(name) ?? []), goal]);
  }
  return (
    <>
      <GameScore data={data} now={now} />
      {[...periods].map(([name, goals]) => (
        <Group
          key={name}
          heading="h3"
          name={name}
          className="office-game__group"
        >
          <ul className="office-game__goals" aria-label={name}>
            {goals.map(({ key, ours, time }) => (
              <li key={key}>
                <span className="office-game__when">
                  {time?.replace(/^0(?=\d:)/, "")}
                </span>
                {ours ? (
                  <Plate number={ours.numeral} name={ours.scorer} size={36} />
                ) : (
                  <Crest team={them} size={36} decorative />
                )}
                <span className="office-game__what">
                  <b>{ours ? ours.scorer : them.name}</b>
                  {!!ours?.assists.length && (
                    <small>{assistWords(ours.assists)}</small>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </Group>
      ))}
    </>
  );
}
