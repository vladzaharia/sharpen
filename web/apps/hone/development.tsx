import { ArrowRight, Layers, Timer } from "lucide-react";
import { type RefObject, useState } from "react";
import {
  Action,
  Actions,
  Button,
  Foot,
  Group,
  Meter,
  Poster,
} from "../../../packages/ui/src";
import { paintProps } from "../../../packages/ui/src/paint";
import { development } from "../../../src/team/coaching/development";
import { trainingPosition } from "../../../src/team/coaching/practice-reads";
import { exercise } from "../../../src/training/away/session";
import { previewDrill } from "../../../src/training/practice";
import { stages } from "../../../src/training/skills";
import { goaliePace } from "../../../src/training/summary";
import { useSignal } from "../../offline/signal";
import { Touches } from "../../shell/side";
import { MovingStage } from "./away/moving";
import { DrillStill, plusPaint } from "./film";
import { FilmStyles } from "./film/styles";
import type { HomeProps } from "./hub";
import { Frame, SKILL_PLAN } from "./learn/frame";
import { broken } from "./replay/answer";
import { useWide } from "./replay/use-wide";
import { Pic } from "./workouts/parts";
import workouts from "./workouts/workouts.css?url";

type Plan = NonNullable<ReturnType<typeof development>>;

/** The skill being built, and the others to choose from. */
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
  const online = useSignal().on;
  const [time, move] = useState(0);
  const [playing] = useState(
    () => !globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches,
  );
  const role = trainingPosition(data, staff);
  const path = development(data.practice, role);
  if (staff || !path) return null;
  const { skill, steps, step, options, count, watch, next } = path;
  const x = previewDrill(step.i, step);
  if (!x) return null;
  const away = exercise(skill.away);
  const choose = (skill: string) =>
    void send({ op: "goal", position: role, skill });
  const all = (
    <Skills
      options={options}
      chosen={skill.id}
      blocked={busy || !online}
      choose={choose}
    />
  );
  const watching = (
    <Group name="What to watch for">
      <p>{watch}</p>
      <p className="hf-meta">{x.target}</p>
    </Group>
  );
  return (
    <Frame
      root={root}
      head={SKILL_PLAN}
      fact={`${count} of ${steps.length}`}
      busy={busy}
      onBack={onBack}
      below={
        !wide && (
          <div {...paintProps("black")} className="hl-ground hl-side">
            {watching}
            {all}
          </div>
        )
      }
    >
      <FilmStyles href={workouts} />
      <div className="hone-workouts__twin hl-twin" key={skill.id}>
        <div className="hone-workouts__twin-gym">
          {away && (
            <MovingStage
              id={away.id}
              label={away.title}
              time={time}
              playing={playing}
              move={move}
              press={() => go("away", away.id)}
              opens
            />
          )}
        </div>
        <button
          type="button"
          className="hone-workouts__twin-ice"
          aria-label={`Open ${x.title}`}
          onClick={() => go(step.i, step.detail)}
        >
          <DrillStill drill={x} />
        </button>
      </div>
      <div className="hl-ask">
        <Poster lines={broken(skill.title)} cap={wide ? 0.09 : 0.12} />
        <p>{skill.cue}</p>
        <Meter label="Drills practiced" value={count} max={steps.length} />
      </div>
      <Foot>
        <div className="hl-stand">
          <Button
            variant="primary"
            size="big"
            wide
            disabled={busy || (count === steps.length && !online)}
            onClick={() =>
              count === steps.length ? choose(next.id) : go(step.i, step.detail)
            }
          >
            <span className="hl-two">
              {count === steps.length ? (
                <span>
                  <ArrowRight aria-hidden />
                  Next skill · {next.title}
                </span>
              ) : (
                <>
                  <span>
                    <Timer aria-hidden />
                    Start {x.title}
                  </span>
                  <b>{x.minutes} min</b>
                </>
              )}
            </span>
          </Button>
          <Actions>
            <Action
              sign={<Layers />}
              disabled={busy}
              onClick={() => go("path", skill.id)}
            >
              All {steps.length} drills
            </Action>
          </Actions>
        </div>
        {away && (
          <Button wide disabled={busy} onClick={() => go("away", away.id)}>
            TrainAway · {away.title}
          </Button>
        )}
        {step.net && <span className="hf-meta">{goaliePace(step.i)}</span>}
      </Foot>
      {wide && (
        <Touches
          beside
          of="hone.development"
          title="Skill to build"
          paint={plusPaint}
        >
          <div className="hl-side">
            {all}
            {watching}
          </div>
        </Touches>
      )}
    </Frame>
  );
}

/** Every skill as its figure and its board. A press makes it the one to build. */
function Skills({
  options,
  chosen,
  blocked,
  choose,
}: {
  options: Plan["options"];
  chosen: string;
  blocked: boolean;
  choose: (id: string) => void;
}) {
  return (
    <Group name="Skill to build">
      <div className="hf-habits" role="radiogroup" aria-label="Skill to build">
        {options.map(({ skill }) => {
          const all = stages(skill);
          const first = all[0];
          const board = first && previewDrill(first.i, first);
          const away = exercise(skill.away);
          return (
            <label className="hf-habit hl-skill-row" key={skill.id}>
              <input
                type="radio"
                name="hone-skill"
                value={skill.id}
                checked={skill.id === chosen}
                disabled={blocked}
                onChange={() => choose(skill.id)}
              />
              <span className="hl-pair">
                {away && <Pic id={away.id} />}
                {board && <DrillStill drill={board} />}
              </span>
              <span className="hf-habit__words">
                <b>{skill.title}</b>
                <small>{all.length} drills</small>
              </span>
            </label>
          );
        })}
      </div>
    </Group>
  );
}
