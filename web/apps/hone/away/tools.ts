import type {
  StrengthChange,
  StrengthState,
} from "../../../../src/training/away/session";
import type {
  Workout,
  WorkoutChange,
} from "../../../../src/training/away/workout";

export type Submit = (
  change: StrengthChange | WorkoutChange,
  /** The page says a failure itself, so nothing else does. */
  says?: { inlineFailure?: boolean },
) => Promise<boolean>;
export type Tools = {
  state: StrengthState;
  busy: boolean;
  send: Submit;
  open: (key: string) => void;
  back: () => void;
  editRoutine: (sheet: Workout, id?: string) => void;
};

export function clock(seconds: number) {
  const part = (n: number) => String(Math.floor(n) % 60).padStart(2, "0");
  return [
    Math.floor(seconds / 3600) || undefined,
    seconds >= 3600 ? part(seconds / 60) : Math.floor(seconds / 60),
    part(seconds),
  ]
    .filter((n) => n !== undefined)
    .join(":");
}
