import { ClipboardCheck, SquarePen } from "lucide-react";
import { useState } from "react";
import {
  Action,
  Actions,
  ConfirmDialog,
  Foot,
  Group,
  Poster,
  RowList,
} from "../../../../packages/ui/src";
import { LOG } from "../../../../src/copy";
import { planKey, safety } from "../../../../src/training/away/session";
import { setCount } from "../../../../src/training/away/workout";
import { positionName } from "../../../../src/training/platform";
import { plural } from "../../../team/format";
import { LogRow } from "./log-parts";
import {
  dateOf,
  idsOf,
  lastDone,
  linesOf,
  logged,
  ROW,
  type Room,
  strong,
  TENSE,
  type Work,
} from "./model";
import { Beside, LineRow, Lineup, Place, Scale, Start, Watch } from "./parts";

export function WorkoutPage({ work, ...room }: Room & { work: Work }) {
  const { state, busy, open, back, browse, change, editRoutine } = room;
  const [asked, ask] = useState(false);
  const plan = state.plan ?? [];
  const same = planKey(plan) === planKey(idsOf(work.sheet));
  const done = lastDone(state, work);
  const sets = plural(setCount(work.sheet), "set");
  const before = logged(state.log).filter((l) => l.item.key === work.id);
  async function copy() {
    if (await change("copy", work.id)) {
      ask(false);
      open("plan");
    }
  }
  return (
    <Place
      title="Workout"
      named
      {...{ back, busy, browse }}
      fact={done ? `Last done ${dateOf(done.at)}` : undefined}
      field={
        <>
          <Lineup sheet={work.sheet} open={open} />
          <Poster as="h1" lines={linesOf(work.name)} cap={0.115} />
          <div className="hone-workouts__toscale">
            <Scale sheet={work.sheet} />
            <p>
              <b>{work.minutes} min</b>
              <b>{sets}</b>
              <span>{strong(work)}</span>
              <span>{TENSE[work.rating.intensity]} intensity</span>
              {work.role && <span>{positionName(work.role)}</span>}
            </p>
          </div>
          <Foot>
            <Start
              {...{ state, busy, open }}
              begin={() => change("start", work.id)}
            />
            <Actions>
              <Action
                sign={<SquarePen />}
                disabled={busy}
                onClick={() => editRoutine(work.sheet)}
              >
                Customize
              </Action>
              <Action
                sign={<ClipboardCheck />}
                disabled={busy}
                onClick={() => {
                  if (same) open("plan");
                  else if (plan.length) ask(true);
                  else void copy();
                }}
              >
                {same ? "View plan" : "Use as plan"}
              </Action>
            </Actions>
            <Watch {...{ state, busy }} sheet={work.sheet} name={work.name} />
          </Foot>
        </>
      }
    >
      <Beside of="Workout" title={work.name}>
        <Group name="Exercises" fact={String(work.sheet.lines.length)}>
          <RowList label="Exercises" cells={ROW}>
            {work.sheet.lines.map((l) => (
              <LineRow key={l.id} line={l} open={open} />
            ))}
          </RowList>
        </Group>
        <p className="hone-workouts__safe">{safety}</p>
        {before.length > 0 && (
          <Group name={LOG}>
            <ul className="hone-log__rows">
              {before.slice(0, 3).map((l) => (
                <LogRow key={l.item.id} {...l} state={state} open={open} />
              ))}
            </ul>
          </Group>
        )}
      </Beside>
      {asked && (
        <ConfirmDialog
          title="Replace your plan?"
          confirm="Replace"
          cancel="Keep it"
          busy={busy}
          onClose={() => ask(false)}
          onConfirm={copy}
        >
          {plural(plan.length, "exercise")} in it now.
        </ConfirmDialog>
      )}
    </Place>
  );
}
