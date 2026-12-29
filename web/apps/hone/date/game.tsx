import { useQuery } from "@tanstack/react-query";
import { Play } from "lucide-react";
import { type CSSProperties, type ReactNode, useState } from "react";
import { nextIndex } from "../../../../packages/ui/src/slab";
import type { ReplayListing } from "../../../../src/team/coaching/replay-format";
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
import { playsAt, useFoundGoals } from "./found";
import { shiftBars } from "./model";
import { Strip } from "./strip";

type Props = {
  guild: string;
  team: string;
  staff: boolean;
  game: string;
  /** The film of the whole game. A goal found on it plays from there. */
  film?: ReplayListing;
  onWatch: (at: number) => void;
  /** The length of each shift, where the film was read. */
  shifts?: readonly number[];
  /** A practice has no goals of its own to read. */
  session?: boolean;
  /** Whose goals the pale flags are. */
  them: string;
  result?: { us: number; them: number; decidedIn?: string | null };
  /** The strip as the picture of the page, with what stands there when nothing
   * is known, or what the strip opens. "all" is both, one under the other. */
  part: "picture" | "lists" | "all";
  blank?: ReactNode;
};

/** The night in one strip: the goals of both teams over the shifts. */
export function Game({ session, ...props }: Props) {
  if (session)
    return <Night {...props} name="Shifts" waiting={false} steps={[]} />;
  return props.staff ? <RallyGame {...props} /> : <StrideGame {...props} />;
}

function StrideGame(props: Omit<Props, "session">) {
  const { data, isPending } = useQuery(gameQuery(props.guild, props.game));
  return (
    <Night
      {...props}
      waiting={isPending}
      steps={data?.played ? goalSteps(data.played) : []}
    />
  );
}

function RallyGame(props: Omit<Props, "session">) {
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
  part,
  blank = null,
  shifts,
  them,
  steps,
  waiting,
  guild,
  team,
  staff,
  film,
  onWatch,
}: Omit<Props, "session" | "game" | "result"> & {
  name?: string;
  steps: RecapStep[];
  waiting: boolean;
}) {
  const shown = part !== "picture" && steps.length > 0;
  const found = useFoundGoals(guild, team, staff, shown ? film : undefined);
  const plays = playsAt(steps, found ?? []);
  const bars = shiftBars(shifts);
  if (!bars.length && !steps.length && !waiting) return blank;
  const at = spread(steps as GoalStep[]);
  const strip = (
    <Strip
      large={part === "picture"}
      flags={steps.map((step, n) => ({
        key: step.key,
        words: step.score?.join("–") ?? String(n + 1),
        ours: !!step.ours,
        at: (at[n] ?? 0) / 100,
      }))}
      ticks={
        isTimed(steps)
          ? ["1st", "2nd", "3rd"].map((words, n) => ({
              words,
              at: (n * 0.88) / 3,
            }))
          : []
      }
    >
      {bars.length > 0 && <Shifts bars={bars} />}
    </Strip>
  );
  if (part === "picture") return strip;
  if (part === "lists" && !steps.length) return null;
  return (
    <section className="hone-date__game">
      <h2 className="hone-date__h">{part === "lists" ? "Goals" : name}</h2>
      {part === "all" && strip}
      {steps.length > 0 && (
        <Rows label="Goals" plain small>
          {steps.map((step) => {
            const from = plays.get(step.key);
            const name = !step.ours
              ? them
              : isNamed(step.ours.scorer)
                ? step.ours.scorer
                : "Goal";
            const score = step.score?.join("–");
            return (
              <Row
                key={step.key}
                item={step.key}
                name={name}
                says={["Watch", name, score].filter(Boolean).join(" ")}
                fact={timeOf(step)}
                end={
                  <span className="hone-date__goal">
                    {film && (
                      <i data-on={from === undefined ? undefined : ""}>
                        {from !== undefined && <Play aria-hidden />}
                      </i>
                    )}
                    {score}
                  </span>
                }
                onOpen={from === undefined ? undefined : () => onWatch(from)}
              />
            );
          })}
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
