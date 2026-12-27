import { Check, Minus, Plus, Trash2, Undo2 } from "lucide-react";
import { useState } from "react";
import { Button, Segmented, TextField } from "../../../../packages/ui/src";
import type {
  Exercise,
  ExerciseId,
} from "../../../../src/training/away/catalog";
import {
  type Action,
  type Attempt,
  type Dose,
  grams,
  kinds,
  type LoadUnit,
  limits,
  type Movement,
  measure,
  movementFor,
  previousSet,
  type SetEdit,
  type SetKind,
  type WorkoutLog,
  weightText,
} from "../../../../src/training/away/workout";
import { Task } from "../../../shell/side";

type Fields = { load: string; value: string; kind: SetKind };
export type Changes = Record<
  string,
  { exercise: ExerciseId; set: number; fields: Fields }
>;
export type Apply = (action: Action) => Promise<boolean>;
/** Only what names a dumbbell is lifted by weight. */
export const weighted = (x: Exercise) => /dumbbell/i.test(x.equipment);
/** What an empty weight means. */
export const bare = (x: Exercise) =>
  x.equipment === "None" ? "Bodyweight" : "No weight";
/** A set still to come, with the weight of the one before it. A weight that was planned stays. */
function ahead(line: Movement, set: number) {
  const own = line.sets[set];
  if (!own || own.order || own.grams !== undefined) return own;
  const before = line.sets.slice(0, set).findLast((s) => s.order);
  return before?.grams === undefined ? own : { ...own, grams: before.grams };
}
function parse(
  fields: Fields,
  x: Exercise,
  original: Attempt,
  unit: LoadUnit,
): Dose | undefined {
  const input = fields.load.trim().replace(",", ".");
  const value = Number(fields.value);
  // Untouched round-tripped loads must not drift between units.
  const load =
    input === weightText(original.grams, unit)
      ? original.grams
      : grams(Number(input), unit);
  if (
    !/^\d+$/.test(fields.value) ||
    value < 1 ||
    value > measure(x).max ||
    (input && !/^(?:\d+\.?\d{0,2}|\.\d{1,2})$/.test(input)) ||
    (load && load > 1_000_000)
  )
    return;
  return { value, kind: fields.kind, grams: load };
}
export function updates(lines: Movement[], edits: Changes, unit: LoadUnit) {
  const result: SetEdit[] = [];
  for (const { exercise, set, fields } of Object.values(edits)) {
    const line = lines.find((l) => l.id === exercise);
    const original = line && ahead(line, set);
    const dose =
      original && parse(fields, movementFor(exercise), original, unit);
    if (!dose) return;
    result.push({ exercise, set, dose });
  }
  return result;
}
function display(set: Attempt, unit: LoadUnit): Fields {
  return {
    load: weightText(set.grams, unit),
    value: String(set.value),
    kind: set.kind ?? "Working",
  };
}

/** What a set says now, what is wrong with it, and how to change it. */
export function setState(
  line: Movement,
  set: number,
  unit: LoadUnit,
  edits: Changes,
  write: (next: Changes) => void,
) {
  const x = movementFor(line.id);
  const { label, max } = measure(x);
  const attempt = ahead(line, set) as Attempt;
  const id = `${x.id}-${set}`;
  const original = display(attempt, unit);
  const fields = edits[id]?.fields ?? original;
  const dose = parse(fields, x, attempt, unit);
  const invalid = dose
    ? undefined
    : !/^\d+$/.test(fields.value) ||
        Number(fields.value) < 1 ||
        Number(fields.value) > max
      ? `Enter 1–${max} ${label}.`
      : `Enter a load up to ${weightText(1_000_000, unit)} ${unit}.`;
  function patch(changes: Partial<Fields>) {
    const next = { ...edits };
    const value = { ...fields, ...changes };
    if (
      value.value === original.value &&
      value.load === original.load &&
      value.kind === original.kind
    )
      delete next[id];
    else next[id] = { exercise: x.id, set, fields: value };
    write(next);
  }
  return {
    attempt,
    fields,
    dose,
    invalid,
    patch,
    changed: !!edits[id],
    done: !!attempt.order,
    id,
  };
}

/** One number, to type or to step. */
export function Dial({
  label,
  says,
  value,
  step,
  unit,
  none,
  disabled,
  change,
}: {
  label: string;
  says: string;
  value: string;
  step: number;
  unit: string;
  /** What it says with no number in it. */
  none?: string;
  disabled: boolean;
  change: (value: string) => void;
}) {
  const number = Number(value.replace(",", ".")) || 0;
  const to = (by: number) => {
    const next = Math.max(0, Math.round((number + by) * 100) / 100);
    change(next || !none ? String(next) : "");
  };
  return (
    <div className="hone-workout__dial">
      <button
        type="button"
        aria-label={`Less ${says}`}
        disabled={disabled || number <= 0}
        onClick={() => to(-step)}
      >
        <Minus aria-hidden />
      </button>
      <label data-none={(none && !value) || undefined}>
        <input
          aria-label={label}
          inputMode={step < 5 && unit === "reps" ? "numeric" : "decimal"}
          autoComplete="off"
          placeholder={none ?? "—"}
          size={4}
          disabled={disabled}
          value={value}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => change(e.currentTarget.value)}
        />
        {(value || !none) && <span aria-hidden>{unit}</span>}
      </label>
      <button
        type="button"
        aria-label={`More ${says}`}
        disabled={disabled}
        onClick={() => to(step)}
      >
        <Plus aria-hidden />
      </button>
    </div>
  );
}

/** The sets of one exercise: done, next and still to come. A press opens the set. */
export function Tiles({
  line,
  unit,
  edits,
  current,
  half,
  busy,
  pick,
  add,
}: {
  line: Movement;
  unit: LoadUnit;
  edits: Changes;
  current?: number;
  /** How far a hold with two sides has come. */
  half?: "one" | "change" | "two";
  busy: boolean;
  pick: (set: number) => void;
  add?: () => void;
}) {
  const x = movementFor(line.id);
  const { timed, sides } = measure(x);
  return (
    <ol className="hone-workout__tiles" aria-label={`Sets, ${x.title}`}>
      {line.sets.map((attempt, set) => {
        const fields =
          edits[`${x.id}-${set}`]?.fields ??
          display(ahead(line, set) ?? attempt, unit);
        const done = !!attempt.order;
        const said = `${fields.value}${timed ? " s" : ""}`;
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: a set is its place
          <li key={set}>
            <button
              type="button"
              disabled={busy}
              aria-current={set === current ? "step" : undefined}
              data-done={done || undefined}
              data-half={set === current ? half : undefined}
              aria-label={[
                `Set ${set + 1} · ${x.title}`,
                timed ? said : `${said} reps`,
                fields.load && `${fields.load} ${unit}`,
                fields.kind,
                done && "done",
              ]
                .filter(Boolean)
                .join(" · ")}
              onClick={() => pick(set)}
            >
              <b>
                {fields.value}
                {timed && <span> s</span>}
              </b>
              <small>
                {done && <Check aria-hidden />}
                {fields.load
                  ? `${fields.load} ${unit}`
                  : fields.kind !== "Working"
                    ? fields.kind
                    : sides && !done && "each side"}
              </small>
            </button>
          </li>
        );
      })}
      {add && (
        <li>
          <button
            type="button"
            className="hone-workout__tile-add"
            aria-label={`Add set, ${x.title}`}
            disabled={busy || line.sets.length >= limits.sets}
            onClick={add}
          >
            <Plus aria-hidden />
          </button>
        </li>
      )}
    </ol>
  );
}

/** One set in full: its numbers, its kind, and taking it back or away. */
export function SetTask({
  line,
  set,
  unit,
  edits,
  write,
  apply,
  busy,
  live,
  log,
  close,
}: {
  line: Movement;
  set: number;
  unit: LoadUnit;
  edits: Changes;
  write: (next: Changes) => void;
  apply: Apply;
  busy: boolean;
  live: boolean;
  log: WorkoutLog[];
  close: () => void;
}) {
  const x = movementFor(line.id);
  const { timed, sides } = measure(x);
  // Closed without saving, the set reads as it did before.
  const [before] = useState(edits);
  const { fields, dose, invalid, patch, done, changed, id } = setState(
    line,
    set,
    unit,
    edits,
    write,
  );
  const name = `Set ${set + 1} · ${x.title}`;
  const previous = previousSet(log, x.id, set);
  const dirty = edits[id] !== before[id];
  function drop() {
    const next = { ...edits };
    if (before[id]) next[id] = before[id];
    else delete next[id];
    write(next);
    close();
  }
  return (
    <Task
      title={`${x.title}, set ${set + 1}`}
      paint="plus"
      busy={busy}
      unsaved={dirty}
      onClose={drop}
      footer={
        <Button
          variant="primary"
          disabled={busy || !dose}
          onClick={async () => {
            if (
              !changed ||
              (await apply(
                live && done && dose
                  ? { move: "edit", exercise: x.id, set, dose }
                  : { move: "update" },
              ))
            )
              close();
          }}
        >
          Save
        </Button>
      }
    >
      <div className="hone-workout__form">
        <div className="hone-workout__pair">
          <TextField
            label={timed ? "Seconds" : "Reps"}
            aria-label={`${name} · ${timed ? "seconds" : "reps"}`}
            inputMode="numeric"
            autoComplete="off"
            value={fields.value}
            disabled={busy}
            onChange={(e) => patch({ value: e.currentTarget.value })}
          />
          <TextField
            label={`Load, ${unit}`}
            aria-label={`${name} · ${unit}`}
            inputMode="decimal"
            autoComplete="off"
            placeholder={bare(x)}
            value={fields.load}
            disabled={busy}
            onChange={(e) => patch({ load: e.currentTarget.value })}
          />
        </div>
        {invalid && (
          <p className="hone-workout__invalid" role="alert">
            {invalid}
          </p>
        )}
        {sides && <strong>Each side</strong>}
        <Segmented
          label="Set type"
          hideLabel
          options={kinds.map((kind) => ({ value: kind, label: kind }))}
          value={fields.kind}
          disabled={busy}
          onValueChange={(kind) => patch({ kind: kind as typeof fields.kind })}
        />
        {previous && (
          <p className="hone-workout__last">
            Last time{" "}
            <b>
              {[previous.value, weightText(previous.grams, unit)]
                .filter(Boolean)
                .join(" × ")}
              {previous.grams !== undefined && ` ${unit}`}
            </b>
          </p>
        )}
        {live && done && (
          <Button
            variant="secondary"
            disabled={busy}
            onClick={async () => {
              if (await apply({ move: "uncheck", exercise: x.id, set }))
                close();
            }}
          >
            <Undo2 aria-hidden />
            Not done
          </Button>
        )}
        <Button
          variant="quiet"
          disabled={line.sets.length === 1 || busy || done}
          onClick={async () => {
            if (await apply({ move: "remove-set", exercise: x.id, set }))
              close();
          }}
        >
          <Trash2 aria-hidden />
          Remove set
        </Button>
      </div>
    </Task>
  );
}
