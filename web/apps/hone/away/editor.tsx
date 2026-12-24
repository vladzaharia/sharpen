import { Pause, Pencil, Play, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import {
  Button,
  ConfirmDialog,
  IconButton,
  Progress,
  TextField,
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
  nextSet,
  repeatSheet,
  secondsLeft,
  setCount,
  type Workout,
} from "../../../../src/training/away/workout";
import { plural } from "../../../team/format";
import { Segmented } from "../../../team/segmented";
import { Heading } from "../practice/drill";
import { PickExercise, SetupLine, ViewExercise, WorkoutName } from "./options";
import { type Apply, type Changes, Sets, updates } from "./sets";
import { clock, type Tools } from "./tools";

type Dialog =
  | "pick"
  | "name"
  | "stop"
  | "finish"
  | "abandon"
  | { move: "options" | "guide" | "remove" | "replace"; id: ExerciseId };
export type RoutineDraft = { sheet: Workout; id?: string };
type Props = Tools & {
  active?: ActiveWorkout;
  draft?: RoutineDraft;
  now: number;
  receivedAt: number;
  done: (where: "log" | "sessions" | "routines") => void;
};
function WorkoutClock({
  active,
  now,
  receivedAt,
  busy,
  apply,
}: {
  active: ActiveWorkout;
  now: number;
  receivedAt: number;
  busy: boolean;
  apply: Apply;
}) {
  const [tick, set] = useState(() => Date.now());
  useEffect(() => {
    if (active.paused !== undefined) return;
    const update = () => set(Date.now());
    update();
    const timer = window.setInterval(update, 1000);
    document.addEventListener("visibilitychange", update);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, [active.paused]);
  const paused = active.paused !== undefined;
  const time =
    active.paused ?? now + Math.max(0, Math.floor((tick - receivedAt) / 1000));
  const elapsed = elapsedSeconds(active, time);
  const left = secondsLeft(active, time);
  return (
    <>
      <div className="hp-line">
        {elapsed !== undefined && (
          <strong className="ha-time" role="timer" aria-label="Workout time">
            {clock(elapsed)}
          </strong>
        )}
        <Button
          variant="quiet"
          disabled={busy}
          onClick={() => void apply({ move: paused ? "resume" : "pause" })}
        >
          {paused ? (
            <Play size={17} aria-hidden />
          ) : (
            <Pause size={17} aria-hidden />
          )}
          {paused ? "Resume" : "Pause"}
        </Button>
      </div>
      {active.rest !== undefined && active.rest > 0 && (
        <div className="hp-line ha-recovery">
          {left > 0 ? (
            <>
              <strong role="timer" aria-label="Rest">
                Rest {clock(left)}
              </strong>
              <div>
                <Button
                  variant="quiet"
                  disabled={paused || busy || left >= limits.rest}
                  onClick={() => void apply({ move: "extend-rest" })}
                >
                  +15s
                </Button>
                <Button
                  variant="quiet"
                  disabled={paused || busy}
                  onClick={() => void apply({ move: "skip-rest" })}
                >
                  Skip rest
                </Button>
              </div>
            </>
          ) : (
            <strong role="status">Rest complete</strong>
          )}
        </div>
      )}
    </>
  );
}
export function Editor(props: Props) {
  const { state, active, draft, busy, send, back, done, now, receivedAt } =
    props;
  const [routine, update] = useState<Workout>(() =>
    draft ? repeatSheet(draft.sheet) : { name: "", lines: [] },
  );
  const [edits, write] = useState<Changes>({});
  const [dialog, show] = useState<Dialog>();
  const [modified, mark] = useState(false);
  const unit = state.unit ?? DEFAULT_LOAD_UNIT;
  const sheet = (active && activeSheet(active)) ?? routine;
  const next = nextSet(sheet);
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
    if (await apply({ move: "finish" })) {
      toast("Workout logged", "success");
      done("log");
    }
  }
  function close() {
    show(undefined);
  }
  const form = { sheet, busy, apply, close };
  const add = (
    <Button
      disabled={busy || paused || sheet.lines.length >= limits.exercises}
      variant={sheet.lines.length ? "secondary" : "primary"}
      onClick={() => show("pick")}
    >
      <Plus aria-hidden size={17} />
      Add exercise
    </Button>
  );
  const checked = active?.done ?? 0;
  const title = draft
    ? draft.id
      ? "Edit routine"
      : "New routine"
    : sheet.name;
  return (
    <>
      <Heading title={title} busy={busy} back={() => void leave()}>
        {active && (
          <IconButton
            label="Workout details"
            variant="quiet"
            disabled={busy || paused}
            onClick={() => show("name")}
          >
            <Pencil aria-hidden size={18} />
          </IconButton>
        )}
      </Heading>
      <div className="hp-columns ha-editor">
        <section className="hp-stack ha-controls">
          {active ? (
            <div className="ha-status">
              <WorkoutClock
                active={active}
                now={now}
                receivedAt={receivedAt}
                busy={busy}
                apply={apply}
              />
              {total > 0 ? (
                <Progress
                  label={
                    paused
                      ? "Paused"
                      : next
                        ? movementFor(next.line.id).title
                        : "All sets done"
                  }
                  max={total}
                  value={checked}
                  valueText={`${checked} / ${plural(total, "set")}`}
                />
              ) : null}
              {sheet.note && <p>{sheet.note}</p>}
            </div>
          ) : (
            <>
              <TextField
                label="Routine name"
                required
                maxLength={limits.name}
                value={sheet.name}
                disabled={busy}
                onChange={(e) => {
                  mark(true);
                  update({ ...sheet, name: e.currentTarget.value });
                }}
              />
              <TextField
                label="Note"
                maxLength={limits.note}
                value={sheet.note ?? ""}
                disabled={busy}
                onChange={(e) => {
                  mark(true);
                  update({ ...sheet, note: e.currentTarget.value });
                }}
              />
            </>
          )}
          <div className="hp-line ha-units">
            <strong>Total load</strong>
            <Segmented label="Load unit" hideLabel fill>
              {(["kg", "lb"] as const).map((u) => (
                <Button
                  disabled={busy || paused || dirty}
                  key={u}
                  aria-pressed={u === unit}
                  onClick={() => {
                    if (u !== unit)
                      void send({ op: "workout", move: "unit", unit: u });
                  }}
                >
                  {u}
                </Button>
              ))}
            </Segmented>
          </div>
          <div className="hp-actions ha-main-actions">
            {sheet.lines.length === 0 && add}
            {active ? (
              <Button
                variant={checked > 0 ? "primary" : "secondary"}
                disabled={busy || !checked || !pending}
                onClick={() =>
                  checked < total ? show("finish") : void finish()
                }
              >
                Finish workout
              </Button>
            ) : (
              <Button
                variant="primary"
                disabled={busy || !pending || !total || !sheet.name.trim()}
                onClick={() => void save()}
              >
                Save routine
              </Button>
            )}
            {active && (
              <Button
                variant="quiet"
                onClick={() => show("stop")}
                disabled={busy}
              >
                Discard
              </Button>
            )}
          </div>
        </section>
        <div className="hp-stack ha-exercises">
          {sheet.lines.map((line, i) => (
            <Sets
              key={line.id}
              line={line}
              unit={unit}
              live={!!active}
              busy={busy || paused}
              applying={busy}
              log={state.log}
              edits={edits}
              write={write}
              apply={apply}
              first={!i}
              last={i === sheet.lines.length - 1}
              paired={!!(line.pair || sheet.lines[i - 1]?.pair)}
              guide={() => show({ move: "guide", id: line.id })}
              configure={() => show({ move: "options", id: line.id })}
              replace={() => show({ move: "replace", id: line.id })}
              remove={() => show({ move: "remove", id: line.id })}
            />
          ))}
          {dirty && (
            <div className="hp-actions">
              {active && (
                <Button
                  disabled={busy || !pending}
                  onClick={() => void apply({ move: "update" })}
                >
                  Save changes
                </Button>
              )}
              <Button disabled={busy} variant="quiet" onClick={() => write({})}>
                Reset values
              </Button>
            </div>
          )}

          {sheet.lines.length > 0 && add}
          <p className="hp-meta">{safety}</p>
        </div>
      </div>
      {dialog === "name" && <WorkoutName {...form} />}
      {dialog === "pick" && <PickExercise {...form} />}
      {typeof dialog === "object" &&
        line &&
        (dialog.move === "options" ? (
          <SetupLine {...form} line={line} />
        ) : dialog.move === "guide" ? (
          <ViewExercise id={line.id} close={close} />
        ) : dialog.move === "replace" ? (
          <PickExercise {...form} replace={line.id} />
        ) : (
          <ConfirmDialog
            title="Remove exercise?"
            busy={busy}
            tone="danger"
            confirm="Remove"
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
