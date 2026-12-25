import { Ellipsis, Plus, Save } from "lucide-react";
import type { ReactNode } from "react";
import {
  Button,
  Group,
  IconButton,
  Menu,
  MenuItem,
  TextField,
} from "../../../../packages/ui/src";
import type { ExerciseId } from "../../../../src/training/away/catalog";
import { equipmentLabel, safety } from "../../../../src/training/away/session";
import {
  type LoadUnit,
  limits,
  measure,
  movementFor,
  type Workout,
} from "../../../../src/training/away/workout";
import { useTop } from "../../../shell/stage";
import { useWide } from "../replay/use-wide";
import type { Room } from "../workouts/model";
import { Lineup, Pic, Place, Scale } from "../workouts/parts";
import { type Apply, type Changes, Tiles } from "./sets";

/** A routine being written: the line of its movements, its name, and each one's sets. */
export function RoutineSheet({
  sheet,
  unit,
  edits,
  apply,
  units,
  busy,
  off,
  title,
  ready,
  rename,
  save,
  back,
  browse,
  add,
  open,
  openSet,
}: Pick<Room, "back" | "browse" | "busy"> & {
  sheet: Workout;
  unit: LoadUnit;
  edits: Changes;
  apply: Apply;
  units: ReactNode;
  off: boolean;
  title: string;
  ready: boolean;
  rename: (change: { name?: string; note?: string }) => void;
  save: () => void;
  add: () => void;
  open: (
    move: "options" | "guide" | "remove" | "replace",
    id: ExerciseId,
  ) => void;
  openSet: (id: ExerciseId, set: number) => void;
}) {
  // Its exercises lie under the right end of the header.
  useTop("plus", false, useWide() ? "black" : undefined);
  return (
    <Place
      title={title}
      className="hone-workout hone-workout--routine"
      {...{ back, browse, busy }}
      field={
        <div className="hone-workout__over">
          {sheet.lines.length > 0 && (
            <Lineup
              sheet={sheet}
              open={(id) => open("guide", id as ExerciseId)}
            />
          )}
          <TextField
            className="hone-workout__name"
            label="Routine name"
            hideLabel
            placeholder="Routine name"
            required
            maxLength={limits.name}
            value={sheet.name}
            disabled={busy}
            onChange={(e) => rename({ name: e.currentTarget.value })}
          />
          {sheet.lines.length > 0 && <Scale sheet={sheet} />}
          <Button
            variant="primary"
            size="big"
            wide
            disabled={off || !ready}
            onClick={save}
          >
            <Save aria-hidden />
            Save routine
          </Button>
          <div className="hone-workout__pair">
            <Button
              variant="secondary"
              disabled={off || sheet.lines.length >= limits.exercises}
              onClick={add}
            >
              <Plus aria-hidden />
              Add exercise
            </Button>
            <Button variant="secondary" disabled={busy} onClick={back}>
              Cancel
            </Button>
          </div>
        </div>
      }
    >
      <Group
        name="Exercises"
        fact={`${sheet.lines.length} of ${limits.exercises}`}
        action={units}
      >
        {sheet.lines.length > 0 && (
          <ul className="hone-workout__lines">
            {sheet.lines.map((line, i) => {
              const x = movementFor(line.id);
              const options = `Options · ${x.title}`;
              const exercise = x.id;
              return (
                <li key={line.id} aria-label={x.title}>
                  <Pic id={line.id} />
                  <div className="hone-workout__named">
                    <button type="button" onClick={() => open("guide", x.id)}>
                      {x.title}
                    </button>
                    <small>
                      {[
                        equipmentLabel(x.equipment),
                        measure(x).sides && "Each side",
                        (line.pair || sheet.lines[i - 1]?.pair) && "Superset",
                        line.note,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </small>
                  </div>
                  <Button
                    variant="quiet"
                    disabled={off}
                    onClick={() => open("options", x.id)}
                  >
                    Rest {line.rest}s
                  </Button>
                  <Menu
                    label={options}
                    disabled={off}
                    trigger={
                      <IconButton
                        label={options}
                        variant="quiet"
                        disabled={off}
                      >
                        <Ellipsis aria-hidden />
                      </IconButton>
                    }
                  >
                    <MenuItem onClick={() => open("options", x.id)}>
                      Rest, notes and supersets
                    </MenuItem>
                    <MenuItem onClick={() => open("guide", x.id)}>
                      View exercise
                    </MenuItem>
                    <MenuItem
                      disabled={!i}
                      onClick={() => void apply({ move: "earlier", exercise })}
                    >
                      Move up
                    </MenuItem>
                    <MenuItem
                      disabled={i === sheet.lines.length - 1}
                      onClick={() => void apply({ move: "later", exercise })}
                    >
                      Move down
                    </MenuItem>
                    <MenuItem onClick={() => open("replace", x.id)}>
                      Replace exercise
                    </MenuItem>
                    <MenuItem onClick={() => open("remove", x.id)}>
                      Remove exercise
                    </MenuItem>
                  </Menu>
                  <Tiles
                    {...{ line, unit, edits }}
                    busy={off}
                    pick={(set) => openSet(x.id, set)}
                    add={() => void apply({ move: "add-set", exercise })}
                  />
                </li>
              );
            })}
          </ul>
        )}
      </Group>
      <div className="hone-workout__form">
        <TextField
          label="Note"
          maxLength={limits.note}
          value={sheet.note ?? ""}
          disabled={busy}
          onChange={(e) => rename({ note: e.currentTarget.value })}
        />
        <p className="hone-workout__safety">{safety}</p>
      </div>
    </Place>
  );
}
