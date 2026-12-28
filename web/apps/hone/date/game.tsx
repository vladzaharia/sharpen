import { useQuery } from "@tanstack/react-query";
import { type CSSProperties, useState } from "react";
import { nextIndex } from "../../../../packages/ui/src/slab";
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
  /** A practice has no goals of its own to read. */
  session?: boolean;
  /** Whose goals the pale flags are. */
  them: string;
  result?: { us: number; them: number; decidedIn?: string | null };
};

/** The night in one strip: the goals of both teams over the shifts. */
export function Game({ staff, session, ...props }: Props) {
  if (session)
    return <Night {...props} name="Shifts" waiting={false} steps={[]} />;
  return staff ? <RallyGame {...props} /> : <StrideGame {...props} />;
}

function StrideGame(props: Omit<Props, "staff" | "session">) {
  const { data, isPending } = useQuery(gameQuery(props.guild, props.game));
  return (
    <Night
      {...props}
      waiting={isPending}
      steps={data?.played ? goalSteps(data.played) : []}
    />
  );
}

function RallyGame(props: Omit<Props, "staff" | "session">) {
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
  name = "Game",
  shifts,
  them,
  steps,
  waiting,
}: Pick<Props, "shifts" | "them"> & {
  name?: string;
  steps: RecapStep[];
  waiting: boolean;
}) {
  const bars = shiftBars(shifts);
  if (!bars.length && !steps.length && !waiting) return null;
  const at = spread(steps as GoalStep[]);
  return (
    <section className="hone-date__game">
      <h2 className="hone-date__h">{name}</h2>
      <div className="hone-date__strip">
        <div>
          {(steps.length > 0 || waiting) && (
            <div className="hone-date__flags" aria-hidden="true">
              {steps.map((step, n) => (
                <span
                  key={step.key}
                  className="hone-date__flag"
                  data-ours={step.ours ? "" : undefined}
                  style={{ "--at": `${at[n]}%`, "--n": n } as CSSProperties}
                >
                  <b>{step.score?.join("–") ?? n + 1}</b>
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
          {bars.length > 0 && <Shifts bars={bars} />}
        </div>
      </div>
      {steps.length > 0 && (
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
      )}
    </section>
  );
}

/** Every shift as a bar. The line under them says the one that is lit: the
 * longest, until another one is pressed. The arrows go from one to the next. */
export function Shifts({ bars }: { bars: ReturnType<typeof shiftBars> }) {
  const [picked, pick] = useState<number>();
  const longest = Math.max(
    0,
    bars.findIndex((bar) => bar.longest),
  );
  const lit = picked === undefined ? longest : picked;
  const bar = bars[lit];
  if (!bar) return null;
  return (
    <div className="hone-date__shifts">
      <fieldset aria-label="Shifts">
        {bars.map((one, n) => (
          <button
            key={one.n}
            type="button"
            aria-label={`Shift ${one.n}, ${filmClock(one.seconds)}`}
            aria-pressed={n === lit}
            tabIndex={n === lit ? 0 : -1}
            style={{ "--share": one.share, "--n": one.n } as CSSProperties}
            onClick={() => pick(n)}
            onKeyDown={(event) => {
              const next = nextIndex(event.key, n, bars.length);
              if (next === null) return;
              event.preventDefault();
              pick(next);
              const row = event.currentTarget.parentElement;
              (row?.children[next] as HTMLElement | undefined)?.focus();
            }}
          >
            <i />
          </button>
        ))}
      </fieldset>
      <small>{plural(bars.length, "shift")}</small>
      <small
        data-lit=""
        style={
          {
            "--at": `${Math.min(62, (lit / bars.length) * 100)}%`,
          } as CSSProperties
        }
      >
        {picked === undefined ? "Longest" : `Shift ${bar.n},`}{" "}
        {filmClock(bar.seconds)}
      </small>
    </div>
  );
}
