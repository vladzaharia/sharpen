import { Check, Ellipsis, Plus, Timer } from "lucide-react";
import { useState } from "react";
import {
  Button,
  IconButton,
  Menu,
  MenuItem,
  Modal,
  Sheet,
  TextField,
} from "../../../../packages/ui/src";
import type {
  Exercise,
  ExerciseId,
} from "../../../../src/training/away/catalog";
import { equipmentLabel } from "../../../../src/training/away/session";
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
import { Choice } from "../practice/catalog";
import { Countdown } from "../practice/countdown";

type Fields = { load: string; value: string; kind: SetKind };
export type Changes = Record<
  string,
  { exercise: ExerciseId; set: number; fields: Fields }
>;
export type Apply = (action: Action) => Promise<boolean>;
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
    const original = lines.find((l) => l.id === exercise)?.sets[set];
    const dose =
      original && parse(fields, movementFor(exercise), original, unit);
    if (!dose) return;
    result.push({ exercise, set, dose });
  }
  return result;
}
function editId(x: Exercise, set: number) {
  return `${x.id}-${set}`;
}
function display(set: Attempt, unit: LoadUnit): Fields {
  return {
    load: weightText(set.grams, unit),
    value: String(set.value),
    kind: set.kind ?? "Working",
  };
}
type Options = {
  line: Movement;
  unit: LoadUnit;
  busy: boolean;
  applying: boolean;
  live: boolean;
  edits: Changes;
  write: (next: Changes) => void;
  apply: Apply;
  log: WorkoutLog[];
};
function AttemptRow({
  line,
  unit,
  busy,
  applying,
  live,
  edits,
  write,
  apply,
  log,
  attempt,
  set,
}: Options & { attempt: Attempt; set: number }) {
  const [dialog, show] = useState(false);
  const x = movementFor(line.id);
  const { timed, label, max } = measure(x);
  const id = editId(x, set);
  const original = display(attempt, unit);
  const fields = edits[id]?.fields ?? original;
  const previous = previousSet(log, x.id, set);
  const dose = parse(fields, x, attempt, unit);
  const number = set + 1,
    done = !!attempt.order;
  const name = `Set ${number} · ${x.title}`;
  const changed = !!edits[id];
  const mark = done ? (changed ? "Save" : "Undo") : "Complete";
  const patch = (changes: Partial<Fields>) => {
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
  };
  function submit() {
    if (!dose || busy) return;
    if (done && !changed) void apply({ move: "uncheck", exercise: x.id, set });
    else
      void apply({ move: done ? "edit" : "check", exercise: x.id, set, dose });
  }
  return (
    <div className="ha-set-entry" data-complete={done || undefined}>
      <div className="ha-set-grid">
        <Button
          className="ha-set-type"
          aria-label={`${name} · ${fields.kind}`}
          variant="quiet"
          disabled={busy}
          onClick={() => show(true)}
        >
          {fields.kind === "Working"
            ? number
            : fields.kind === "Warm-up"
              ? "W"
              : "D"}
        </Button>
        <span className="ha-previous">
          {previous
            ? [weightText(previous.grams, unit), previous.value]
                .filter(Boolean)
                .join(" × ")
            : "—"}
        </span>
        <TextField
          label={`${name} · ${unit}`}
          hideLabel
          disabled={applying}
          readOnly={busy}
          inputMode="decimal"
          autoComplete="off"
          placeholder="—"
          value={fields.load}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => patch({ load: e.currentTarget.value })}
        />
        <TextField
          label={`${name} · ${label}`}
          hideLabel
          disabled={applying}
          readOnly={busy}
          inputMode="numeric"
          autoComplete="off"
          value={fields.value}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => patch({ value: e.currentTarget.value })}
        />
        {live && (
          <IconButton
            label={`${mark} set ${number} · ${x.title}`}
            aria-pressed={done}
            variant={done && !changed ? "primary" : "secondary"}
            disabled={!dose || busy}
            onClick={submit}
          >
            <Check size={19} aria-hidden />
          </IconButton>
        )}
      </div>
      {!dose && (
        <div role="alert" className="ha-invalid">
          {!/^\d+$/.test(fields.value) ||
          Number(fields.value) < 1 ||
          Number(fields.value) > max
            ? `Enter 1–${max} ${label}.`
            : `Enter a load up to ${weightText(1_000_000, unit)} ${unit}.`}
        </div>
      )}
      {dialog && (
        <Sheet title={name} busy={applying} onClose={() => show(false)}>
          <div className="ha-form">
            <Choice
              label="Set type"
              options={kinds}
              value={fields.kind}
              set={(kind) => {
                patch({ kind: kind as SetKind });
                show(false);
              }}
            />
            {timed && (
              <span>
                {fields.value} {label}
              </span>
            )}
            <Button
              disabled={line.sets.length === 1 || busy || done}
              onClick={async () => {
                if (await apply({ move: "remove-set", exercise: x.id, set }))
                  show(false);
              }}
            >
              Remove set
            </Button>
          </div>
        </Sheet>
      )}
    </div>
  );
}
export function Sets(
  props: Options & {
    first: boolean;
    last: boolean;
    guide: () => void;
    configure: () => void;
    replace: () => void;
    remove: () => void;
    paired: boolean;
  },
) {
  const {
    line,
    busy,
    unit,
    apply,
    guide,
    configure,
    replace,
    remove,
    first,
    last,
    live,
    paired,
  } = props;
  const [timer, showTimer] = useState<number>();
  const x = movementFor(line.id);
  const { timed, sides } = measure(x);
  const current = line.sets.findIndex((s) => !s.order);
  const next = Math.max(current, 0);
  const exercise = x.id;
  const options = `Options · ${x.title}`;
  const target = Number(
    props.edits[editId(x, next)]?.fields.value ?? line.sets[next]?.value,
  );
  return (
    <section
      className="ha-lift"
      aria-label={x.title}
      data-live={live || undefined}
    >
      <div className="ha-movement">
        <h2>
          <button type="button" disabled={busy} onClick={guide}>
            {x.title}
          </button>
        </h2>
        <Menu
          label={options}
          disabled={busy}
          trigger={
            <IconButton label={options} variant="quiet" disabled={busy}>
              <Ellipsis aria-hidden size={20} />
            </IconButton>
          }
        >
          <MenuItem onClick={configure}>Rest, notes and supersets</MenuItem>
          <MenuItem onClick={guide}>View exercise</MenuItem>
          <MenuItem
            disabled={first}
            onClick={() => void apply({ move: "earlier", exercise })}
          >
            Move up
          </MenuItem>
          <MenuItem
            disabled={last}
            onClick={() => void apply({ move: "later", exercise })}
          >
            Move down
          </MenuItem>
          <MenuItem
            disabled={line.sets.some((s) => !!s.order)}
            onClick={replace}
          >
            Replace exercise
          </MenuItem>
          <MenuItem onClick={remove}>Remove exercise</MenuItem>
        </Menu>
      </div>
      <div className="ha-details">
        <span>
          {[
            equipmentLabel(x.equipment),
            sides && "Each side",
            paired && "Superset",
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
        <Button variant="quiet" disabled={busy} onClick={configure}>
          Rest {line.rest}s
        </Button>
      </div>
      {line.note && <p className="ha-note">{line.note}</p>}
      <div className="ha-set-grid ha-set-labels" aria-hidden>
        <span>Set</span>
        <span>Previous</span>
        <span>{unit}</span>
        <span>{timed ? "Sec" : "Reps"}</span>
        {live && <span>Done</span>}
      </div>
      {line.sets.map((s, set) => (
        <AttemptRow key={editId(x, set)} {...props} set={set} attempt={s} />
      ))}
      <div className="hp-actions ha-add-set">
        <Button
          variant="quiet"
          disabled={busy || line.sets.length >= limits.sets}
          onClick={() => void apply({ move: "add-set", exercise })}
        >
          <Plus size={16} aria-hidden />
          Add set
        </Button>
        {live && timed && (
          <Button
            variant="quiet"
            disabled={
              busy || !Number.isInteger(target) || target <= 0 || target > 3600
            }
            onClick={() => showTimer(target)}
          >
            <Timer size={16} aria-hidden />
            Timer
          </Button>
        )}
      </div>
      {timer !== undefined && (
        <Modal title={x.title} onClose={() => showTimer(undefined)}>
          <div className="ha-form">
            <Countdown
              total={timer}
              label={sides ? "Time per side" : "Hold time"}
              paused={busy}
            />
            {sides && <strong>Each side</strong>}
          </div>
        </Modal>
      )}
    </section>
  );
}
