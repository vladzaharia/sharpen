import { JerseyDisc } from "../../packages/ui/src/jersey-disc";
import type { GoalRow } from "../../src/team/scoring";
import { useChangeMotion } from "./motion";

const periods = new Map([
  [1, "1st"],
  [2, "2nd"],
  [3, "3rd"],
]);

/** Only our goals are reported. Do not infer intermediate scores or
 * overtime from the final score, a missing period or a missing clock. */
export function GoalTimeline({
  team,
  goals,
  plain,
}: {
  team: string;
  goals?: readonly GoalRow[];
  plain?: readonly string[];
}) {
  const rows = goals?.length ? goals : plain;
  const count = useChangeMotion<HTMLHeadingElement>(rows?.length, "receipt");
  if (!rows?.length) return null;
  const seen = new Map<string, number>();
  return (
    <section className="goal-timeline" aria-label="Goals by period">
      <h2 ref={count}>{team ? `${team} goals` : "Goals"}</h2>
      {/* biome-ignore lint/a11y/noRedundantRoles: Safari drops lists with hidden markers. */}
      <ol role="list">
        {rows.map((goal) => {
          const key = JSON.stringify(goal);
          const occurrence = (seen.get(key) ?? 0) + 1;
          seen.set(key, occurrence);
          if (typeof goal === "string")
            return <li key={`${key}-${occurrence}`}>{goal}</li>;
          const period = goal.overtime ? "OT" : periods.get(goal.period ?? 0);
          return (
            <li className="goal-timeline__row" key={`${key}-${occurrence}`}>
              <span className="goal-timeline__period">
                {period}
                {!goal.overtime && period && (
                  <span className="sr-only"> period</span>
                )}
              </span>
              <JerseyDisc
                number={goal.numeral}
                variant={goal.mine ? "me" : "default"}
              />
              <span className="goal-timeline__names">
                <b>{goal.scorer}</b>
                {goal.assists.length > 0 && (
                  <small>
                    <span className="sr-only">Assisted by </span>
                    {goal.assists.join(", ")}
                  </small>
                )}
              </span>
              {goal.time && (
                <span className="goal-timeline__time">
                  {goal.time.replace(/^0(?=\d:)/, "")}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
