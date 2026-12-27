import {
  ArrowDown,
  ArrowUp,
  Check,
  Eye,
  ListPlus,
  Pause,
  Pencil,
  Play,
  Plus,
  Replace,
  RotateCcw,
  SkipForward,
  Timer,
  Trash2,
  Weight,
  X,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import {
  Button,
  ConfirmDialog,
  Group,
  ListRow,
  RowList,
  toast,
} from "../../../../packages/ui/src";
import { recordWorkout } from "../../../../src/training/away/actions";
import type { ExerciseId } from "../../../../src/training/away/catalog";
import {
  activeSheet,
  safety,
  sheetKey,
} from "../../../../src/training/away/session";
import {
  type Action,
  type ActiveWorkout,
  DEFAULT_LOAD_UNIT,
  elapsedSeconds,
  limits,
  movementFor,
  repeatSheet,
  setCount,
  type Workout,
} from "../../../../src/training/away/workout";
import { Task } from "../../../shell/side";
import { plural } from "../../../team/format";
import { Segmented } from "../../../team/segmented";
import { FilmStyles } from "../film/styles";
import type { Room } from "../workouts/model";
import type { Ending } from "./finished";
import { PickExercise, SetupLine, ViewExercise, WorkoutName } from "./options";
import { RoutineSheet } from "./routine";
import { RunningWorkout, useSignal } from "./running";
import { type Changes, SetTask, updates } from "./sets";
import styles from "./workout.css?url";

type Dialog =
  | "pick"
  | "name"
  | "stop"
  | "finish"
  | "abandon"
  | { move: "more"; id?: ExerciseId }
  | { move: "set"; id: ExerciseId; set: number }
  | { move: "options" | "guide" | "remove" | "replace"; id: ExerciseId };
export type RoutineDraft = { sheet: Workout; id?: string };
type Props = Room & {
  active?: ActiveWorkout;
  draft?: RoutineDraft;
  now: number;
  receivedAt: number;
  /** What the workout was as it was finished, and nothing if it was not. */
  ended: (ending?: Ending) => void;
  done: (where: "sessions" | "routines") => void;
};
export function Editor(props: Props) {
  const {
    state,
    active,
    draft,
    busy,
    send,
    back,
    browse,
    done,
    ended,
    now,
    receivedAt,
  } = props;
  const online = useSignal();
  const [routine, update] = useState<Workout>(() =>
    draft ? repeatSheet(draft.sheet) : { name: "", lines: [] },
  );
  const [edits, write] = useState<Changes>({});
  const [dialog, show] = useState<Dialog>();
  const [modified, mark] = useState(false);
  const [picked, pick] = useState<ExerciseId>();
  const unit = state.unit ?? DEFAULT_LOAD_UNIT;
  const sheet = (active && activeSheet(active)) ?? routine;
  const total = setCount(sheet);
  const paused = active?.paused !== undefined;
  const dirty = Object.keys(edits).length > 0;
  const line =
    typeof dialog === "object"
      ? sheet.lines.find((l) => l.id === dialog.id)
      : undefined;
  const pending = updates(sheet.lines, edits, unit);
  function revise(action: Action): Workout | undefined {
    if (!pending) return;
    const key = sheetKey(sheet);
    const run = { key, at: 0, sheet, done: 0 };
    const result = recordWorkout(
      { ...state, active: run },
      { op: "workout", ...action, key, edits: pending },
      0,
    );
    return result.active?.sheet;
  }
  async function apply(action: Action) {
    if (!pending) {
      toast("Check the highlighted set.", "error");
      return false;
    }
    try {
      if (active) {
        if (
          !(await send({
            op: "workout",
            ...action,
            key: active.key,
            ...(pending.length ? { edits: pending } : {}),
          }))
        )
          return false;
      } else {
        const edited = revise(action);
        if (!edited) return false;
        update(edited);
        mark(true);
      }
      write({});
      return true;
    } catch (e) {
      toast(e instanceof Error ? e.message : "Check your workout.", "error");
      return false;
    }
  }
  async function leave() {
    if (draft && (modified || dirty)) show("abandon");
    else if (!active || !dirty || (await apply({ move: "update" }))) back();
  }
  async function save() {
    const sheet = revise({ move: "update" });
    if (!sheet) return;
    if (
      await send({ op: "workout", move: "save-routine", sheet, id: draft?.id })
    ) {
      toast("Routine saved", "success");
      done("routines");
    }
  }
  async function finish() {
    if (!active) return;
    const time =
      active.paused ??
      now + Math.max(0, Math.floor((Date.now() - receivedAt) / 1000));
    ended({
      sheet: revise({ move: "update" }) ?? sheet,
      seconds: elapsedSeconds(active, time),
    });
    if (await apply({ move: "finish" })) toast("Workout logged", "success");
    else ended();
  }
  function close() {
    show(undefined);
  }
  const form = { sheet, busy, apply, close };
  const checked = active?.done ?? 0;
  const off = busy || !online;
  const id = typeof dialog === "object" ? dialog.id : undefined;
  const at = line ? sheet.lines.indexOf(line) : -1;
  /** Does one thing to the workout and puts the list of them away. */
  async function act(action: Action) {
    if (await apply(action)) close();
  }
  const open = line ? line.sets.findIndex((s) => !s.order) : -1;
  // The only set of an exercise stays, and the workout comes back to it at the end.
  const later =
    line &&
    [...sheet.lines.slice(at + 1), ...sheet.lines.slice(0, at)].find((l) =>
      l.sets.some((s) => !s.order),
    );
  const only = line?.sets.length === 1;
  async function skip() {
    if (!line) return;
    if (!only) return act({ move: "remove-set", exercise: line.id, set: open });
    pick(later?.id);
    close();
  }
  const row = (
    name: string,
    sign: ReactNode,
    go: () => void,
    disabled = false,
  ) => (
    <ListRow
      name={name}
      lead={sign}
      open={<button type="button" disabled={disabled} onClick={go} />}
    />
  );
  const units = (
    <Segmented label="Load unit" hideLabel>
      {(["kg", "lb"] as const).map((u) => (
        <Button
          disabled={off || paused || dirty}
          key={u}
          aria-pressed={u === unit}
          onClick={() => {
            if (u !== unit) void send({ op: "workout", move: "unit", unit: u });
          }}
        >
          {u}
        </Button>
      ))}
    </Segmented>
  );
  return (
    <>
      <FilmStyles href={styles} />
      {active ? (
        <RunningWorkout
          {...{ active, sheet, unit, edits, write, apply, busy }}
          {...{ now, receivedAt, browse, picked, pick }}
          log={state.log}
          back={() => void leave()}
          openSet={(id, set) => show({ move: "set", id, set })}
          add={() => show("pick")}
          more={(id) => show({ move: "more", id })}
          setup={(id) => show({ move: "options", id })}
          finish={() => (checked < total ? show("finish") : void finish())}
        />
      ) : (
        <RoutineSheet
          {...{ sheet, unit, edits, apply, units, browse }}
          busy={busy}
          off={off}
          title={draft?.id ? "Edit routine" : "New routine"}
          ready={!!pending && total > 0 && !!sheet.name.trim()}
          rename={(change) => {
            mark(true);
            update({ ...sheet, ...change });
          }}
          save={() => void save()}
          back={() => void leave()}
          add={() => show("pick")}
          open={(move, id) => show({ move, id })}
          openSet={(id, set) => show({ move: "set", id, set })}
        />
      )}
      {typeof dialog === "object" && dialog.move === "set" && line && (
        <SetTask
          {...{ line, unit, edits, write, apply, close }}
          set={dialog.set}
          busy={off || paused}
          live={!!active}
          log={state.log}
        />
      )}
      {typeof dialog === "object" && dialog.move === "more" && (
        <Task
          title={line ? movementFor(line.id).title : sheet.name || "Workout"}
          paint="plus"
          busy={busy}
          unsaved={false}
          onClose={close}
        >
          <div className="hone-workout__form hone-workout__more">
            {line && id && (
              <RowList label="Exercise" cells={{ lead: true }}>
                {row(
                  "Skip set",
                  <SkipForward aria-hidden />,
                  () => void skip(),
                  off || paused || open < 0 || (only && !later),
                )}
                {row(
                  "Add set",
                  <Plus aria-hidden />,
                  () => void act({ move: "add-set", exercise: id }),
                  off || paused || line.sets.length >= limits.sets,
                )}
                {row(
                  "Rest, notes and supersets",
                  <Timer aria-hidden />,
                  () => show({ move: "options", id }),
                  off || paused,
                )}
                {row("View exercise", <Eye aria-hidden />, () =>
                  show({ move: "guide", id }),
                )}
                {row(
                  "Replace exercise",
                  <Replace aria-hidden />,
                  () => show({ move: "replace", id }),
                  off || paused || line.sets.some((s) => !!s.order),
                )}
                {row(
                  "Move up",
                  <ArrowUp aria-hidden />,
                  () => void act({ move: "earlier", exercise: id }),
                  off || paused || at === 0,
                )}
                {row(
                  "Move down",
                  <ArrowDown aria-hidden />,
                  () => void act({ move: "later", exercise: id }),
                  off || paused || at === sheet.lines.length - 1,
                )}
              </RowList>
            )}
            <Group name="Workout">
              <RowList label="Workout" cells={{ lead: true, action: true }}>
                {row(
                  paused ? "Resume workout" : "Pause workout",
                  paused ? <Play aria-hidden /> : <Pause aria-hidden />,
                  () => void act({ move: paused ? "resume" : "pause" }),
                  off,
                )}
                {row(
                  "Finish workout",
                  <Check aria-hidden />,
                  () => {
                    if (checked < total) show("finish");
                    else {
                      close();
                      void finish();
                    }
                  },
                  off || !checked || !pending,
                )}
                {row(
                  "Add exercise",
                  <ListPlus aria-hidden />,
                  () => show("pick"),
                  off || paused || sheet.lines.length >= limits.exercises,
                )}
                {row(
                  "Workout details",
                  <Pencil aria-hidden />,
                  () => show("name"),
                  off || paused,
                )}
                {dirty &&
                  row(
                    "Reset values",
                    <RotateCcw aria-hidden />,
                    () => write({}),
                    busy,
                  )}
                <ListRow
                  name="Weights in"
                  lead={<Weight aria-hidden />}
                  action={units}
                />
              </RowList>
            </Group>
            <div className="hone-workout__losses">
              <RowList label="Remove" cells={{ lead: true }}>
                {line &&
                  id &&
                  row(
                    "Remove exercise",
                    <X aria-hidden />,
                    () => show({ move: "remove", id }),
                    off || paused,
                  )}
                {row(
                  "Discard workout",
                  <Trash2 aria-hidden />,
                  () => show("stop"),
                  off,
                )}
              </RowList>
            </div>
            <p className="hone-workout__safety">{safety}</p>
          </div>
        </Task>
      )}
      {dialog === "name" && <WorkoutName {...form} />}
      {dialog === "pick" && <PickExercise role={props.role} {...form} />}
      {typeof dialog === "object" &&
        line &&
        (dialog.move === "set" ||
        dialog.move === "more" ? null : dialog.move === "options" ? (
          <SetupLine {...form} line={line} />
        ) : dialog.move === "guide" ? (
          <ViewExercise id={line.id} role={props.role} close={close} />
        ) : dialog.move === "replace" ? (
          <PickExercise role={props.role} {...form} replace={line.id} />
        ) : (
          <ConfirmDialog
            title="Remove exercise?"
            busy={busy}
            tone="danger"
            confirm="Remove exercise"
            onClose={close}
            onConfirm={async () => {
              if (await apply({ move: "remove", exercise: line.id })) close();
            }}
          >
            <p>
              {movementFor(line.id).title} · {plural(line.sets.length, "set")}
            </p>
          </ConfirmDialog>
        ))}
      {dialog === "finish" && (
        <ConfirmDialog
          title="Finish early?"
          confirm="Finish workout"
          busy={busy}
          onClose={close}
          onConfirm={finish}
        >
          <p>
            Save {plural(checked, "completed set")} and skip {total - checked}.
          </p>
        </ConfirmDialog>
      )}
      {dialog === "stop" && active && (
        <ConfirmDialog
          title="Discard workout?"
          confirm="Discard workout"
          tone="danger"
          busy={busy}
          onClose={close}
          onConfirm={async () => {
            if (await send({ op: "strength", move: "stop", key: active.key }))
              done("sessions");
          }}
        >
          <p>
            {sheet.name} · {plural(checked, "completed set")}
          </p>
        </ConfirmDialog>
      )}
      {dialog === "abandon" && (
        <ConfirmDialog
          title="Discard changes?"
          tone="danger"
          confirm="Discard"
          cancel="Keep editing"
          busy={busy}
          onClose={close}
          onConfirm={back}
        >
          <p>{sheet.name || "New routine"}</p>
        </ConfirmDialog>
      )}
    </>
  );
}
