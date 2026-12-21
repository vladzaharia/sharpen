import {
  Bookmark,
  ExternalLink,
  ListMinus,
  ListPlus,
  Play,
} from "lucide-react";
import { useState } from "react";
import {
  Button,
  ConfirmDialog,
  Disclosure,
  IconButton,
} from "../../../../packages/ui/src";
import type { Exercise } from "../../../../src/training/away/catalog";
import {
  exerciseLabel,
  forPosition,
  otherPosition,
} from "../../../../src/training/away/positions";
import {
  equipmentLabel,
  exercise,
  exerciseRating,
  planKey,
  planLimit,
  type Routine,
  type StrengthChange,
  type StrengthState,
  safety,
  workload,
} from "../../../../src/training/away/session";
import { prescribe, type Workout } from "../../../../src/training/away/workout";
import { plural } from "../../../team/format";
import { TrainingStats } from "../lesson";
import { Demo } from "./demo";
import { ProgressHistory } from "./history";
import { ExerciseList, WorkoutWatch } from "./library";

type Actions = {
  busy: boolean;
  back: () => void;
  change: (move: StrengthChange["move"], key: string) => Promise<boolean>;
  open: (key: string) => void;
};
export function Save({
  x,
  busy,
  change,
  saved,
}: Pick<Actions, "busy" | "change"> & { x: Exercise; saved: boolean }) {
  return (
    <IconButton
      label={saved ? "Unsave exercise" : "Save exercise"}
      variant="quiet"
      aria-pressed={saved}
      disabled={busy}
      onClick={() => void change(saved ? "unsave" : "save", x.id)}
    >
      <Bookmark size={22} fill={saved ? "currentColor" : "none"} aria-hidden />
    </IconButton>
  );
}
export function Guide({ x }: { x: Exercise }) {
  const other = otherPosition(x);
  return (
    <div className="hp-stack">
      <section className="hp-instructions">
        <div className="hp-line">
          <h2>{x.focus}</h2>
          <span>{exerciseLabel(x)}</span>
        </div>
        <TrainingStats rating={exerciseRating(x)} detail />
        <p>{x.why}</p>
        {other && (
          <p>
            <strong>{other.focus}</strong> · {other.why}
          </p>
        )}
        <strong>{x.muscles}</strong>
      </section>
      <section className="hp-instructions">
        <div className="hp-line">
          <h2>Setup</h2>
          <span>{equipmentLabel(x.equipment)}</span>
        </div>
        <p>{x.setup}</p>
        <ol className="hp-steps">
          {x.steps.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ol>
      </section>
      <section className="hp-instructions">
        <h2>Form check</h2>
        <p>{x.target}</p>
        <p>{x.fix}</p>
        <Disclosure summary="Adjust difficulty">
          <h3>Easier</h3>
          <p>{x.easier}</p>
          <h3>Harder</h3>
          <p>{x.harder}</p>
        </Disclosure>
      </section>
      <a className="ha-guide" href={x.source} target="_blank" rel="noreferrer">
        Exercise guide
        <ExternalLink size={16} aria-hidden />
      </a>
    </div>
  );
}

export function Preview({
  plan,
  customize,
  busy,
  open,
  change,
  state,
  edit,
  library,
  role,
}: Actions & {
  role?: Exercise["role"];
  plan: Routine;
  customize: (sheet: Workout) => void;
  state: StrengthState;
  edit: boolean;
  library: () => void;
}) {
  const [replace, ask] = useState(false);
  const active = state.active;
  const original = exercise(plan.key);
  const x = original && (forPosition(original, role) ?? original);
  const planned = state.plan ?? [];
  const added = x && planned.includes(x.id);
  const Add = added ? ListMinus : ListPlus;
  const matching = planKey(planned) === planKey(plan.moves.map((x) => x.id));
  async function copy() {
    if (!matching && !(await change("copy", plan.key))) return;
    ask(false);
    open("plan");
  }
  const transfer = <WorkoutWatch workout={plan} state={state} />;
  const begin = (
    <>
      <p className="hp-meta">{safety}</p>
      {active ? (
        <Button
          variant="primary"
          disabled={busy}
          onClick={() => open("active")}
        >
          Resume {active.sheet?.name ?? "workout"}
        </Button>
      ) : (
        <Button
          variant="primary"
          disabled={busy}
          onClick={async () => {
            if (await change("start", plan.key)) open("active");
          }}
        >
          <Play size={18} aria-hidden />
          {x ? "Start exercise" : "Start workout"}
        </Button>
      )}
    </>
  );
  if (!x)
    return (
      <div className="hp-columns hp-preset">
        <section className="hp-stack">
          <h2>
            {[
              plan.minutes && `${plan.minutes} min`,
              plan.position,
              plural(plan.sets.length, "set"),
            ]
              .filter(Boolean)
              .join(" · ")}
          </h2>
          <TrainingStats rating={plan.rating} detail />
          <strong>{plan.gear}</strong>
          {begin}
          {transfer}
          <Button
            disabled={busy}
            onClick={() => customize(prescribe(plan.title, plan.moves))}
          >
            Customize routine
          </Button>
          {edit ? (
            <Button
              disabled={busy || planned.length >= planLimit}
              onClick={library}
            >
              Add exercises · {planned.length}/{planLimit}
            </Button>
          ) : (
            <Button
              disabled={busy}
              onClick={() => {
                if (planned.length && !matching) ask(true);
                else void copy();
              }}
            >
              {matching ? "View plan" : "Edit plan"}
            </Button>
          )}
          {replace && (
            <ConfirmDialog
              title="Replace your plan?"
              busy={busy}
              tone="danger"
              confirm="Replace"
              onClose={() => ask(false)}
              onConfirm={copy}
            >
              <p>{plural(planned.length, "exercise")} in your plan</p>
            </ConfirmDialog>
          )}
        </section>
        <ExerciseList
          moves={plan.moves}
          open={open}
          busy={busy}
          edit={edit ? (move, key) => void change(move, key) : undefined}
        />
      </div>
    );
  return (
    <div className="hp-columns hp-movement">
      <div className="hp-stage">
        <div className="hp-line">
          <strong>{workload(x)}</strong>
          <span>Rest {x.rest}s</span>
        </div>
        <div className="hp-actions ha-start">
          {begin}
          <Button
            aria-pressed={!!added}
            disabled={busy || (!added && planned.length >= planLimit)}
            onClick={() => void change(added ? "remove" : "add", x.id)}
          >
            <Add size={18} aria-hidden />
            {added ? "Remove from plan" : "Add to plan"}
          </Button>
          {transfer}
        </div>
        <Demo exercise={x} />
        <ProgressHistory state={state} x={x} open={open} />
      </div>
      <Guide x={x} />
    </div>
  );
}
