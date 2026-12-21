import { Ellipsis, Trash2 } from "lucide-react";
import { useState } from "react";
import {
  Button,
  ConfirmDialog,
  Empty,
  IconButton,
  ListRow,
  Menu,
  MenuItem,
  Metric,
  RowList,
} from "../../../../packages/ui/src";
import type { Exercise } from "../../../../src/training/away/catalog";
import { exerciseLabel } from "../../../../src/training/away/positions";
import {
  equipmentLabel,
  exerciseRating,
  loggedSheet,
  type Routine,
  routine,
  type StrengthState,
  workload,
} from "../../../../src/training/away/session";
import type { AwaySkill } from "../../../../src/training/away/skills";
import {
  elapsedSeconds,
  prescribe,
  setCount,
} from "../../../../src/training/away/workout";
import { skills } from "../../../../src/training/skills";
import { plural, stamp } from "../../../team/format";
import { TrainingList } from "../practice/catalog";
import { PlannerStyles } from "../practice/planner";
import { ToWatch } from "../watch";
import { strengthOffer } from "../watch-plan";
import { Figure } from "./figure";
import { clock } from "./tools";

type Open = (key: string) => void;
export type Reorder = (
  move: "remove" | "earlier" | "later",
  key: string,
) => void;

export function ExerciseList({
  moves,
  open,
  edit,
  busy,
}: {
  moves: Exercise[];
  open: Open;
  edit?: Reorder;
  busy?: boolean;
}) {
  return (
    <TrainingList
      label="Exercises"
      ordered
      rows={moves.map((x, index) => {
        const label = `Edit ${x.title}`;
        return {
          id: x.id,
          title: x.title,
          role: x.role,
          audience: exerciseLabel(x),
          preview: <Figure id={x.id} time={50} />,
          meta: `${workload(x)} · ${equipmentLabel(x.equipment)}`,
          rating: exerciseRating(x),
          choose: () => open(x.id),
          menu: edit && (
            <Menu
              label={label}
              disabled={busy}
              trigger={
                <IconButton variant="quiet" label={label} disabled={busy}>
                  <Ellipsis size={20} aria-hidden />
                </IconButton>
              }
            >
              <MenuItem disabled={!index} onClick={() => edit("earlier", x.id)}>
                Move up
              </MenuItem>
              <MenuItem
                disabled={index === moves.length - 1}
                onClick={() => edit("later", x.id)}
              >
                Move down
              </MenuItem>
              <MenuItem onClick={() => edit("remove", x.id)}>
                Remove from plan
              </MenuItem>
            </Menu>
          ),
        };
      })}
    />
  );
}

export function WorkoutWatch({
  workout,
  state,
  skill,
}: {
  workout: Routine;
  state: StrengthState;
  skill?: AwaySkill;
}) {
  if (state.active) return null;
  return (
    <ToWatch
      create={() =>
        strengthOffer(
          prescribe(workout.title, workout.moves),
          state.unit ?? "kg",
          workout.title,
          skill,
        )
      }
    />
  );
}

export function SkillDetail({
  skill,
  state,
  open,
  ice,
}: {
  skill: AwaySkill;
  state: StrengthState;
  open: Open;
  ice: (id: string) => void;
}) {
  const first = skill.moves[0];
  const workout = routine(skill.workout);
  const related = skills.find((p) => p.id === skill.onIce);
  return (
    <div className="hp-columns">
      <section className="hp-stack">
        {first && <Figure id={first.id} time={50} />}
        <p>{skill.cue}</p>
        {workout && (
          <Button variant="primary" onClick={() => open(workout.key)}>
            {workout.title} · {workout.minutes} min
          </Button>
        )}
        {workout && (
          <WorkoutWatch workout={workout} state={state} skill={skill} />
        )}
        {related && (
          <Button onClick={() => ice(related.id)}>
            OnIce · {related.title}
          </Button>
        )}
      </section>
      <section className="hp-stack">
        <h2>{plural(skill.moves.length, "exercise")}</h2>
        <ExerciseList moves={skill.moves} open={open} />
      </section>
    </div>
  );
}

type Logged = StrengthState["log"][number];
export function Log({
  log,
  archived,
  busy,
  forget,
  open,
  browse,
}: {
  log: Logged[];
  archived?: boolean;
  busy: boolean;
  forget: (id: string) => Promise<boolean>;
  open: Open;
  browse?: () => void;
}) {
  const [target, ask] = useState<Logged>();
  if (!log.length && browse)
    return (
      <Empty action={<Button onClick={browse}>Choose a workout</Button>}>
        No workouts logged.
      </Empty>
    );
  const entries = log.flatMap((item) => {
    const sheet = loggedSheet(item);
    return sheet ? [{ item, sheet }] : [];
  });
  const exercises = entries.reduce((sum, x) => sum + x.sheet.lines.length, 0);
  const sets = entries.reduce((sum, x) => sum + setCount(x.sheet), 0);
  return (
    <div className="hp-stack hp-log">
      <PlannerStyles />
      {archived ? (
        <h2>Saved in Rally</h2>
      ) : (
        <div className="hp-totals" aria-live="polite">
          <Metric
            label={entries.length === 1 ? "Workout" : "Workouts"}
            value={entries.length}
          />
          <Metric
            label={exercises === 1 ? "Exercise" : "Exercises"}
            value={exercises}
          />
          <Metric label={sets === 1 ? "Set" : "Sets"} value={sets} />
        </div>
      )}
      <RowList
        label={archived ? "Saved in Rally" : "Workout log"}
        cells={{ last: true }}
      >
        {entries.map(({ item, sheet }) => {
          const duration = elapsedSeconds(item, item.at);
          return (
            <ListRow
              key={item.id}
              name={sheet.name}
              meta={[
                stamp(item.at),
                duration !== undefined
                  ? clock(duration)
                  : routine(item.key)?.position,
                plural(setCount(sheet), "set"),
              ]
                .filter(Boolean)
                .join(" · ")}
              open={
                <button
                  type="button"
                  onClick={() =>
                    open(`${archived ? "rally" : "log"}-${item.id}`)
                  }
                />
              }
              menu={
                <IconButton
                  variant="quiet"
                  label={`Remove ${sheet.name} from log`}
                  disabled={busy}
                  onClick={() => ask(item)}
                >
                  <Trash2 size={18} aria-hidden />
                </IconButton>
              }
            />
          );
        })}
      </RowList>
      {target && (
        <ConfirmDialog
          title="Remove workout from log?"
          confirm="Remove"
          tone="danger"
          onClose={() => ask(undefined)}
          onConfirm={async () => {
            if (await forget(target.id)) ask(undefined);
          }}
        >
          <p>
            {loggedSheet(target)?.name} · {stamp(target.at)}
          </p>
        </ConfirmDialog>
      )}
    </div>
  );
}
