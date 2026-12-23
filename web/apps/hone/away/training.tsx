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
