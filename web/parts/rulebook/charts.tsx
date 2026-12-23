import type { ReactNode } from "react";
import type { RuleFacts } from "../../../src/team/rules/facts";
import { claimOf, clock, plainMinutes } from "./facts";
import type { Rule } from "./lists";

type Bar = { name: string; value: number; shown: string; lit?: boolean };

/** Values side by side, each as long as it is large. */
function Bars({ label, bars }: { label: string; bars: Bar[] }) {
  const most = Math.max(...bars.map((bar) => bar.value));
  const lit = bars.some((bar) => bar.lit);
  return (
    <dl className="parts-play__bars" aria-label={label}>
      {bars.map((bar) => (
        <div key={bar.name} data-dim={(lit && !bar.lit) || undefined}>
          <dt>{bar.name}</dt>
          <dd>
            {bar.value > 0 && (
              <i
                aria-hidden
                style={{ ["--part" as string]: bar.value / most }}
              />
            )}
            <b>{bar.shown}</b>
          </dd>
        </div>
      ))}
    </dl>
  );
}

const ORDER = ["1st", "2nd", "3rd"];
const ordinal = (n: number) =>
  ORDER[n - 1] ??
  (n % 10 < 4 && n % 10 > 0 && Math.floor((n % 100) / 10) !== 1
    ? `${n}${["st", "nd", "rd"][(n % 10) - 1]}`
    : `${n}th`);
const games = (count: number) => `${count} ${count === 1 ? "game" : "games"}`;

/** The table or the bars of a rule's own numbers. */
export function RuleChart({
  rule,
  facts,
}: {
  rule: Rule;
  facts: RuleFacts | null | undefined;
}): ReactNode {
  const claims = facts?.claims;
  const lengths = claimOf(rule, claims, "penalty_length");
  if (lengths && rule.key === "penalty-lengths") {
    const { early, late } = lengths;
    return (
      <Chart>
        <table className="parts-play__spans">
          <caption className="sr-only">Minutes by period</caption>
          <thead>
            <tr>
              <td />
              {["1st", "2nd", "3rd, OT"].map((one) => (
                <th key={one} scope="col">
                  {one}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {(["minor", "major", "misconduct"] as const).map((kind) => (
              <tr key={kind}>
                <th scope="row">{kind[0]?.toUpperCase() + kind.slice(1)}</th>
                {[early, early, late].map((one, period) => (
                  <td key={ORDER[period]}>
                    <b style={{ ["--minutes" as string]: one[kind] / 60 }}>
                      {plainMinutes(one[kind])}
                    </b>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </Chart>
    );
  }
  if (lengths) {
    const { numerator, denominator } = lengths.carryoverReduction;
    const whole = lengths.early.minor;
    const left = whole * (1 - numerator / denominator);
    return (
      <Chart>
        <Bars
          label="A penalty that goes on"
          bars={[
            { name: "Left after the 2nd", value: whole, shown: clock(whole) },
            { name: "Left in the 3rd", value: left, shown: clock(left) },
          ]}
        />
      </Chart>
    );
  }
  const limit = claimOf(rule, claims, "three_penalty_limit");
  if (limit)
    return (
      <Chart>
        <ol className="parts-play__tally" aria-label="Penalties in a game">
          {Array.from({ length: limit.limit }, (_, at) => (
            <li
              key={ordinal(at + 1)}
              data-out={at + 1 === limit.limit || undefined}
            >
              <span>
                {ordinal(at + 1)}
                {at + 1 === limit.limit && " out"}
              </span>
            </li>
          ))}
        </ol>
      </Chart>
    );
  const ladder = claimOf(rule, claims, "three_penalty_ladder");
  if (ladder)
    return (
      <Chart>
        <Bars
          label="Games for each time"
          bars={[
            ...ladder.steps.map((step) => ({
              name: `${ordinal(step.occurrence)} time`,
              value: step.games,
              shown: games(step.games),
            })),
            {
              name: `${ordinal(ladder.committeeFrom)} time`,
              value: 0,
              shown: "Hearing",
            },
          ]}
        />
      </Chart>
    );
  const majors = (
    [
      ["major_minimum", "1st major"],
      ["second_major_minimum", "2nd major"],
      ["third_major_minimum", "3rd major"],
    ] as const
  ).flatMap(([key, name]) => {
    const claim = claims?.[key];
    return claim?.set === rule.rule_set_id
      ? [
          {
            name,
            value: claim.value.games,
            shown: games(claim.value.games),
            lit: !!claimOf(rule, claims, key),
          },
        ]
      : [];
  });
  if (majors.length > 1 && majors.some((bar) => bar.lit))
    return (
      <Chart>
        <Bars label="Games for each major" bars={majors} />
      </Chart>
    );
  const skaters = claimOf(rule, claims, "roster_skaters");
  if (skaters)
    return (
      <Chart>
        <div
          className="parts-play__roster"
          role="img"
          aria-label={`${skaters.min} to ${skaters.max} skaters`}
        >
          {Array.from({ length: skaters.max }, (_, at) => (
            <i key={ordinal(at + 1)} data-least={at < skaters.min || undefined}>
              {(at + 1 === skaters.min || at + 1 === skaters.max) && at + 1}
            </i>
          ))}
        </div>
      </Chart>
    );
  const playoff = claimOf(rule, claims, "playoff_minimum_games");
  if (playoff && playoff.summer !== playoff.fallWinter)
    return (
      <Chart>
        <Bars
          label="Games to play in the playoffs"
          bars={[
            {
              name: "Fall and winter",
              value: playoff.fallWinter,
              shown: games(playoff.fallWinter),
            },
            {
              name: "Summer",
              value: playoff.summer,
              shown: games(playoff.summer),
            },
          ]}
        />
      </Chart>
    );
  return null;
}

const Chart = ({ children }: { children: ReactNode }) => (
  <div className="parts-play__chart">{children}</div>
);
