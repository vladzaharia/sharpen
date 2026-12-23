import { Ellipsis, Plus, Repeat } from "lucide-react";
import { useEffect, useRef } from "react";
import {
  Action,
  Actions,
  Button,
  Foot,
  Group,
  IconButton,
  Menu,
  MenuItem,
  Poster,
  Reorder,
  RowList,
} from "../../../../packages/ui/src";
import type { ExerciseId } from "../../../../src/training/away/catalog";
import {
  planKey,
  planLimit,
  safety,
} from "../../../../src/training/away/session";
import { movementFor } from "../../../../src/training/away/workout";
import { both, ofKey, presets, ROW, type Room, short } from "./model";
import {
  Beside,
  Lineup,
  Nobody,
  Pic,
  Place,
  Scale,
  Start,
  Watch,
  WorkoutRow,
} from "./parts";

export function Plan({ library, ...room }: Room & { library: () => void }) {
  const { state, busy, open, back, browse, change, editRoutine } = room;
  const plan = state.plan ?? [];
  const key = planKey(plan) ?? "";
  const work = plan.length ? ofKey(key) : undefined;
  const fact = `${plan.length} of ${planLimit}`;
  // Where Remove was pressed: its row takes the focus with it.
  const removed = useRef<{ at: number; length: number }>(null);
  useEffect(() => {
    const from = removed.current;
    if (!from || busy || plan.length >= from.length) return;
    removed.current = null;
    const rows = document.querySelectorAll<HTMLElement>(
      ".hone-workouts__item > button",
    );
    (
      rows[Math.min(from.at, rows.length - 1)] ??
      document.querySelector<HTMLElement>("[data-add]")
    )?.focus();
  }, [busy, plan.length]);
  if (!work)
    return (
      <Place
        title="Workout plan"
        {...{ back, busy, browse, fact }}
        field={
          <Nobody
            ids={["single-leg-balance", "side-plank", "dead-bug"]}
            lines={["Nothing", "in it yet"]}
          >
            <Button
              data-add
              variant="primary"
              size="big"
              wide
              onClick={library}
            >
              <Plus aria-hidden />
              Add exercises
            </Button>
            <Button wide onClick={() => browse("sessions")}>
              Browse workouts
            </Button>
          </Nobody>
        }
      >
        <Beside of="Workout plan" title="Start from a workout">
          <Group name="Start from a workout">
            <RowList label="Workouts" cells={ROW}>
              {["steady-edges", "ankle-control", "steady-start"].map((id) => {
                const w = presets.find((p) => p.id === id);
                return w && <WorkoutRow key={id} work={w} open={open} />;
              })}
            </RowList>
          </Group>
        </Beside>
      </Place>
    );
  /** A step is what the server knows: one place up or down at a time. */
  async function reorder(next: readonly { id: string }[]) {
    const ids = next.map((i) => i.id);
    const from = plan.findIndex((id, i) => id !== ids[i]);
    if (from < 0) return;
    const first = plan[from] as ExerciseId;
    const down = ids.indexOf(first) - from;
    const moved = down > 1 || ids[from] === plan[from + 1];
    const id = moved ? first : (ids[from] as ExerciseId);
    const steps = moved ? down : plan.indexOf(id) - from;
    for (let i = 0; i < steps; i++)
      if (!(await change(moved ? "later" : "earlier", id))) return;
  }
  const rows = work.sheet.lines.map((l) => ({
    id: l.id,
    label: movementFor(l.id).title,
    line: l,
  }));
  return (
    <Place
      title="Workout plan"
      {...{ back, busy, browse, fact }}
      field={
        <>
          <Lineup sheet={work.sheet} open={open} />
          <Poster lines={[`${work.minutes} min`]} cap={0.16} />
          <div className="hone-workouts__toscale">
            <Scale sheet={work.sheet} />
          </div>
          <Foot>
            <Start
              {...{ state, busy, open }}
              begin={() => change("start", key)}
            />
            <Actions>
              <Action
                sign={<Plus />}
                disabled={plan.length >= planLimit}
                onClick={library}
              >
                Add exercises
              </Action>
              <Action
                sign={<Repeat />}
                disabled={busy}
                onClick={() => editRoutine(work.sheet)}
              >
                Make a routine
              </Action>
            </Actions>
            <Watch {...{ state, busy }} sheet={work.sheet} name={work.name} />
          </Foot>
        </>
      }
    >
      <Beside of="Workout plan" title="In order">
        <Group name="In order">
          <Reorder
            label="Exercises"
            items={rows}
            disabled={busy}
            // The menu of a row holds every move.
            up={false}
            onChange={(next) => void reorder(next)}
          >
            {({ id, label, line }, i) => (
              <div className="hone-workouts__item">
                <button type="button" onClick={() => open(id)}>
                  <Pic id={id} />
                  <span>
                    <b>{label}</b>
                    <small>
                      {short(line)}
                      {both(movementFor(id)) && " each side"}
                    </small>
                  </span>
                </button>
                <Menu
                  label={`Actions for ${label}`}
                  trigger={
                    <IconButton label={`Actions for ${label}`}>
                      <Ellipsis aria-hidden />
                    </IconButton>
                  }
                >
                  <MenuItem
                    disabled={busy || i === 0}
                    onClick={() => void change("earlier", id)}
                  >
                    Move up
                  </MenuItem>
                  <MenuItem
                    disabled={busy || i === rows.length - 1}
                    onClick={() => void change("later", id)}
                  >
                    Move down
                  </MenuItem>
                  <MenuItem
                    destructive
                    disabled={busy}
                    onClick={() => {
                      removed.current = { at: i, length: plan.length };
                      void change("remove", id);
                    }}
                  >
                    Remove
                  </MenuItem>
                </Menu>
              </div>
            )}
          </Reorder>
        </Group>
        <p className="hone-workouts__safe">{safety}</p>
      </Beside>
    </Place>
  );
}
