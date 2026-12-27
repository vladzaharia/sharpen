import { RotateCcw } from "lucide-react";
import { type CSSProperties, type ReactNode, type Ref, useState } from "react";
import { Crest, IconButton, Plate, Sweater } from "../../../../packages/ui/src";
import { Styles } from "../../../shell/styles";
import { opponentTeam, ownTeam } from "../shared";
import { iceColors } from "./card-parts";
import styles from "./flow.css?url";
import {
  assistWords,
  type GoalStep,
  isNamed,
  isTimed,
  periodWords,
} from "./goals";
import { leadOf } from "./lead";
import type { useReplay } from "./replay";
import { useView } from "./view";

type Replay = ReturnType<typeof useReplay>;

/** A team keeps one color; the numbers and the trim are white. */
export const clothOf = (color?: string) =>
  color ? { primary: color, secondary: "#ffffff" } : undefined;

const whenOf = (step: GoalStep) =>
  [periodWords(step), step.time].filter(Boolean).join(" ");

/** How it went: a sheet of ice in three periods, the lead as steps on it, and each scorer on
 * the step he made. Pressing one tells it. */
export function Flow({
  steps,
  whole,
  replay,
  children,
}: {
  steps: GoalStep[];
  /** Whether every goal of the night is here. */
  whole: boolean;
  replay: Replay;
  children: ReactNode;
}) {
  const { data } = useView();
  const [asked, setAsked] = useState<string>();
  const { shown, playing } = replay;
  const told = playing
    ? steps[shown === null ? -1 : shown - 1]
    : (steps.find(({ key }) => key === asked) ??
      steps.find(({ ours }) => ours?.mine) ??
      steps[0]);
  const them = opponentTeam(data.game);
  return (
    <>
      <Styles href={styles} />
      {steps.length > 0 && (
        <Sheet
          ref={replay.sheet}
          steps={steps}
          whole={whole}
          shown={shown}
          told={told}
          onTell={(key) => {
            replay.stop();
            setAsked(key);
          }}
        />
      )}
      <div
        className="stride-flow__teller"
        data-empty={!steps.length || undefined}
      >
        {steps.length > 0 && (
          <p
            aria-live={playing ? "off" : "polite"}
            data-mine={told?.ours?.mine || undefined}
            data-paint="steel"
          >
            {told && (
              <>
                {told.ours ? (
                  <Plate
                    number={told.ours.numeral || null}
                    name={told.ours.scorer}
                    me={told.ours.mine}
                  />
                ) : (
                  <Crest team={them} size={34} decorative />
                )}
                <span>
                  <b>
                    {told.ours
                      ? told.ours.mine
                        ? "You"
                        : told.ours.scorer
                      : them.name}
                  </b>{" "}
                  {told.ours && <small>{assistWords(told.ours.assists)}</small>}
                </span>
                <b>{whenOf(told) || (whole && told.score.join("–"))}</b>
              </>
            )}
          </p>
        )}
        <div className="stride-flow__do" data-paint="steel">
          {children}
        </div>
      </div>
    </>
  );
}

function Sheet({
  ref,
  steps,
  whole,
  shown,
  told,
  onTell,
}: {
  ref: Ref<HTMLDivElement>;
  steps: GoalStep[];
  whole: boolean;
  shown: number | null;
  told?: GoalStep;
  onTell: (key: string) => void;
}) {
  const { data } = useView();
  const them = opponentTeam(data.game);
  const scorer = ({ ours }: GoalStep) =>
    !ours
      ? them.name
      : isNamed(ours.scorer)
        ? ours.scorer
        : ownTeam(data.game).name;
  const { at, height, under, level, edge, area, fit } = leadOf(steps, whole);
  return (
    <div
      ref={ref}
      className="stride-flow"
      data-playing={shown !== null || undefined}
      style={
        {
          ...iceColors,
          "--steps": height,
          "--below-line": under,
          "--fit": fit,
        } as CSSProperties
      }
    >
      <div className="stride-flow__ice">
        {isTimed(steps) && <Periods />}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
          <path className="stride-flow__lead" d={area} />
          <path
            className="stride-flow__edge"
            d={edge}
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <i className="stride-flow__tied" />
        <ol aria-label="Goals">
          {steps.map((step, index) => (
            <li
              key={step.key}
              data-goal={index}
              data-theirs={!step.ours || undefined}
              data-ahead={(shown !== null && index >= shown) || undefined}
              style={
                { "--x": at[index], "--level": level[index] } as CSSProperties
              }
            >
              <button
                type="button"
                aria-pressed={step === told}
                aria-label={`${[whenOf(step), `${scorer(step)} scores`].filter(Boolean).join(". ")}${whole ? `, ${step.score.join("–")}` : ""}`}
                onClick={() => onTell(step.key)}
              >
                {step.ours ? (
                  <Sweater
                    number={step.ours.numeral}
                    colors={clothOf(data.game.teamColor)}
                  />
                ) : (
                  <Crest team={them} size={28} decorative />
                )}
                {whole && <b>{step.score.join("–")}</b>}
              </button>
            </li>
          ))}
        </ol>
        {shown !== null && <i className="stride-flow__head" />}
      </div>
    </div>
  );
}

/** The three periods of the sheet. Without a time on any goal it stays one sheet. */
export function Periods() {
  return ["1st", "2nd", "3rd"].map((period, third) => (
    <span
      key={period}
      aria-hidden
      className="stride-flow__period"
      style={{ "--x": (88 / 3) * third } as CSSProperties}
    >
      {period}
    </span>
  ));
}

/** Plays the goals again. It stands before the word of the final. */
export function Again({ replay }: { replay: Replay }) {
  return (
    <IconButton
      className="stride-flow__again"
      variant="quiet"
      label="Play the score again"
      onClick={() => {
        document.scrollingElement?.scrollTo({ top: 0 });
        replay.start();
      }}
    >
      <RotateCcw aria-hidden />
    </IconButton>
  );
}
