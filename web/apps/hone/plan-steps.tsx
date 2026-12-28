import { useState } from "react";
import { Chips, Group } from "../../../packages/ui/src";
import { STEPS } from "../../../src/copy";
import { rivers } from "../../../src/team/coaching/rivers";
import {
  type StepDrill,
  stepDrills,
} from "../../../src/team/coaching/step-card";
import type { Place, Step } from "../../../src/team/coaching/steps";
import { Task } from "../../shell/side";
import { plusPaint } from "./film";
import { AddDrill, Cut } from "./library-strip";
import {
  type Draft,
  type DrillChoice,
  issue,
  type PlanActions,
  preview,
} from "./practice/session";

const PLACES: { value: Place; label: string }[] = [
  { value: "forward", label: "Forwards" },
  { value: "defense", label: "Defense" },
  { value: "goalie", label: "Goalies" },
];

/** The drill a step puts in this plan: the one that is in it, or the first
 * that takes the group as it is. */
export function planDrill(step: Step, { drills, setup }: Draft): DrillChoice {
  const all = stepDrills(step);
  const { i, x } = (all.find(({ i }) => drills.includes(i)) ??
    all.find(({ i }) => !issue(i, setup)) ??
    all[0]) as StepDrill;
  return { i, x: issue(i, setup) ? x : (preview(i, setup) ?? x) };
}

/** What a team can work on, by position. A press adds the drill. */
export function StepsTask({
  actions,
  onClose,
}: {
  actions: PlanActions;
  onClose: () => void;
}) {
  const { plan, busy, full, open, toggle } = actions;
  const [place, show] = useState<Place>("forward");
  const [pressed, press] = useState<string>();
  return (
    <Task title={STEPS} paint={plusPaint} onClose={onClose}>
      <div className="hone-plan__steps">
        <Chips
          label="Position"
          single
          options={PLACES}
          value={[place]}
          onChange={([next]) => next && show(next)}
        />
        {rivers(place, {}).map(({ id, name, steps }) => (
          <Group key={id} name={name}>
            <ul className="hone-library__rows" aria-label={name}>
              {steps.map(({ step }) => {
                const choice = planDrill(step, plan);
                const { i, x } = choice;
                return (
                  <li key={step.id} className="hone-library__drl">
                    <button
                      type="button"
                      className="hone-library__row"
                      onClick={() => open(choice)}
                    >
                      <Cut drill={x} />
                      <span className="hone-library__name">
                        <b>{step.name}</b>
                        <small>{step.cue}</small>
                        <small>
                          {x.title}, {x.minutes} min
                        </small>
                      </span>
                    </button>
                    <AddDrill
                      name={x.title}
                      on={plan.drills.includes(i)}
                      going={busy && pressed === step.id}
                      disabled={busy || !!full?.(i)}
                      press={() => {
                        press(step.id);
                        toggle(choice);
                      }}
                    />
                  </li>
                );
              })}
            </ul>
          </Group>
        ))}
      </div>
    </Task>
  );
}
