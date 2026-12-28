import { ArrowRight } from "lucide-react";
import { type RefObject, useState } from "react";
import { Action, Actions, Foot } from "../../../packages/ui/src";
import { paintProps } from "../../../packages/ui/src/paint";
import { PICK_STEP } from "../../../src/copy";
import { trainingPosition } from "../../../src/team/coaching/practice-reads";
import { stepCard } from "../../../src/team/coaching/step-card";
import { exercise } from "../../../src/training/away/session";
import { goaliePace } from "../../../src/training/summary";
import { Touches } from "../../shell/side";
import { MovingStage } from "./away/moving";
import { plusPaint } from "./film";
import { FilmStyles } from "./film/styles";
import type { HomeProps } from "./hub";
import { Frame, SKILL_PLAN } from "./learn/frame";
import {
  StepActs,
  StepDrills,
  StepList,
  StepTwin,
  StepWords,
} from "./learn/step";
import { useWide } from "./replay/use-wide";
import workouts from "./workouts/workouts.css?url";

/** The next step, and every step to pick from. */
export function SkillPlan({
  data,
  staff,
  go,
  send,
  busy,
  onBack,
  root,
}: HomeProps & {
  onBack: () => void;
  root?: RefObject<HTMLDivElement | null>;
}) {
  const wide = useWide();
  const [time, move] = useState(0);
  const [playing] = useState(
    () => !globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches,
  );
  const card = staff
    ? undefined
    : stepCard(data, trainingPosition(data, staff));
  if (!card) return null;
  const away = exercise(card.exercise.id);
  const all = <StepList data={data} send={send} busy={busy} card={card} />;
  return (
    <Frame
      root={root}
      head={SKILL_PLAN}
      busy={busy}
      onBack={onBack}
      below={
        !wide && (
          <div {...paintProps("black")} className="hl-ground hl-side">
            {all}
          </div>
        )
      }
    >
      <FilmStyles href={workouts} />
      <div className="hone-step" key={card.step.id}>
        <StepTwin
          card={card}
          go={go}
          figure={
            away && (
              <MovingStage
                id={away.id}
                label={away.title}
                time={time}
                playing={playing}
                move={move}
                press={() => go("away", away.id)}
                opens
              />
            )
          }
        />
        <StepWords card={card} cap={wide ? 0.09 : 0.105} />
        <StepActs card={card} go={go} busy={busy} />
      </div>
      <p className="hf-meta">
        {card.x.target}
        {card.x.selectedGoalie &&
          `, ${goaliePace(card.drill.i)?.toLowerCase()}`}
      </p>
      <StepDrills data={data} card={card} go={go} />
      <Foot>
        <Actions>
          <Action
            sign={<ArrowRight />}
            disabled={busy}
            onClick={() => go("onice", "skills")}
          >
            All skills
          </Action>
        </Actions>
      </Foot>
      {wide && (
        <Touches
          beside
          of="hone.development"
          title={PICK_STEP}
          paint={plusPaint}
        >
          <div className="hl-side">{all}</div>
        </Touches>
      )}
    </Frame>
  );
}
