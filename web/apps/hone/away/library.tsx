import { Ellipsis } from "lucide-react";
import { IconButton, Menu, MenuItem } from "../../../../packages/ui/src";
import type { Exercise } from "../../../../src/training/away/catalog";
import { exerciseLabel } from "../../../../src/training/away/positions";
import {
  equipmentLabel,
  exerciseRating,
  type Routine,
  type StrengthState,
  workload,
} from "../../../../src/training/away/session";
import type { AwaySkill } from "../../../../src/training/away/skills";
import {
  DEFAULT_LOAD_UNIT,
  prescribe,
} from "../../../../src/training/away/workout";
import { TrainingList } from "../practice/catalog";
import { ToWatch } from "../watch";
import { strengthOffer } from "../watch-plan";
import { Figure } from "./figure";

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
          state.unit ?? DEFAULT_LOAD_UNIT,
          workout.title,
          skill,
        )
      }
    />
  );
}

type Logged = StrengthState["log"][number];
