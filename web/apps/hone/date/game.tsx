import { useQuery } from "@tanstack/react-query";
import { type CSSProperties, useState } from "react";
import { Chips } from "../../../../packages/ui/src";
import { filmClock } from "../../../../src/team/film-facts";
import { plural } from "../../../team/format";
import { useGameRead } from "../../gameday/data";
import { goalsOf, type RecapStep } from "../../gameday/recap-words";
import { gameQuery } from "../../player/api";
import {
  type GoalStep,
  goalSteps,
  isNamed,
  isTimed,
  periodWords,
  spread,
} from "../../player/game/goals";
import { Row, Rows } from "../one/row";
import { shiftBars } from "./model";

type Props = {
  guild: string;
  staff: boolean;
  game: string;
  /** The length of each shift, where the film was read. */
  shifts?: readonly number[];
  /** Whose goals the pale flags are. */
  them: string;
  result?: { us: number; them: number; decidedIn?: string | null };
};

/** The night in one strip: the goals of both teams over the shifts. */
export function Game({ staff, ...props }: Props) {
  return staff ? <RallyGame {...props} /> : <StrideGame {...props} />;
}

function StrideGame(props: Omit<Props, "staff">) {
  const { data, isPending } = useQuery(gameQuery(props.guild, props.game));
  return (
    <Night
      {...props}
      waiting={isPending}
      steps={data?.played ? goalSteps(data.played) : []}
    />
  );
}

function RallyGame(props: Omit<Props, "staff">) {
  const { data, isPending } = useGameRead(props.guild, props.game);
  const { result } = props;
  const steps =
    data && result
      ? goalsOf(data, { home: result.us, away: result.them }, result.decidedIn)
      : [];
  return <Night {...props} waiting={isPending} steps={steps} />;
}

const timeOf = (step: RecapStep) =>
  [periodWords(step), step.time].filter(Boolean).join(", ");

function Night({
  shifts,
  them,
  steps,
  waiting,
}: Omit<Props, "staff" | "guild" | "game"> & {
  steps: RecapStep[];
  waiting: boolean;
}) {
  const bars = shiftBars(shifts);
  const [asked, ask] = useState<"goals" | "shifts">();
  if (!bars.length && !steps.length && !waiting) return null;
  const view =
    asked && (asked === "goals" ? steps.length : bars.length)
      ? asked
      : bars.length
        ? "shifts"
        : "goals";
  const at = spread(steps as GoalStep[]);
  const longest = bars.find((bar) => bar.longest);
  return (
    <section className="hone-date__game">
      <h2 className="hone-date__h">Game</h2>
      <div className="hone-date__strip" aria-hidden="true">
        <div>
          {(steps.length > 0 || waiting) && (
            <div className="hone-date__flags">
              {steps.map((step, n) => (
                <span
                  key={step.key}
                  className="hone-date__flag"
                  data-ours={step.ours ? "" : undefined}
                  style={{ "--at": `${at[n]}%`, "--n": n } as CSSProperties}
                >
                  {step.score?.join("–") ?? n + 1}
                </span>
              ))}
              {isTimed(steps) &&
                ["1st", "2nd", "3rd"].map((period, n) => (
                  <small
                    key={period}
                    style={{ "--at": `${(n * 88) / 3}%` } as CSSProperties}
                  >
                    {period}
                  </small>
                ))}
            </div>
          )}
          {bars.length > 0 && (
            <div className="hone-date__shifts">
              <div>
                {bars.map((bar) => (
                  <i
                    key={bar.n}
                    data-longest={bar.longest ? "" : undefined}
                    style={
                      { "--share": bar.share, "--n": bar.n } as CSSProperties
                    }
                  />
                ))}
              </div>
              <small>{plural(bars.length, "shift")}</small>
              {longest && (
                <small
                  data-longest=""
                  style={
                    {
                      "--at": `${Math.min(62, ((longest.n - 1) / bars.length) * 100)}%`,
                    } as CSSProperties
                  }
                >
                  Longest {filmClock(longest.seconds)}
                </small>
              )}
            </div>
          )}
        </div>
      </div>
      {bars.length > 0 && steps.length > 0 && (
        <Chips
          single
          label="Game"
          value={[view]}
          options={[
            { value: "shifts", label: "Shifts", count: bars.length },
            { value: "goals", label: "Goals", count: steps.length },
          ]}
          onChange={([next]) => next && ask(next as typeof view)}
        />
      )}
      {view === "goals" && steps.length > 0 ? (
        <Rows label="Goals" plain small>
          {steps.map((step) => (
            <Row
              key={step.key}
              item={step.key}
              name={
                step.ours
                  ? isNamed(step.ours.scorer)
                    ? step.ours.scorer
                    : "Goal"
                  : them
              }
              fact={timeOf(step)}
              end={step.score?.join("–")}
            />
          ))}
        </Rows>
      ) : (
        bars.length > 0 && (
          <ol className="hone-date__lengths" aria-label="Shifts">
            {bars.map((bar) => (
              <li key={bar.n} data-longest={bar.longest ? "" : undefined}>
                <span>{bar.n}</span> {filmClock(bar.seconds)}
                {bar.longest && <em>Longest</em>}
              </li>
            ))}
          </ol>
        )
      )}
    </section>
  );
}
