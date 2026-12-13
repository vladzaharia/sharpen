import { RESULT_ENDED_IN, RESULT_SCORE_RANGE } from "../../src/copy";
import { Field } from "../ui";

/** The result form's fields and checks, shared by the dashboard's Enter result and Game Day's wrap-up. */
export const ENDED = Object.entries({
  REG: "Regulation",
  OT: "Overtime",
  SO: "Shootout",
});

export type ResultValues = {
  goalsFor: string;
  goalsAgainst: string;
  decidedIn: string;
};

export const readResult = (form: FormData): ResultValues => ({
  goalsFor: String(form.get("goalsFor") ?? "").trim(),
  goalsAgainst: String(form.get("goalsAgainst") ?? "").trim(),
  decidedIn: String(form.get("decidedIn") ?? "REG"),
});

const SCORE = /^\d{1,2}$/;

/** The field that is wrong and why, by the server's own rule; null when the score can be sent. */
export function resultProblem(values: ResultValues) {
  for (const field of ["goalsFor", "goalsAgainst"] as const)
    if (!SCORE.test(values[field]))
      return { field, message: RESULT_SCORE_RANGE };
  return null;
}

/** The score as the form holds it: a saved one, or empty. */
export const resultDefaults = (
  saved: {
    goalsFor: number | null;
    goalsAgainst: number | null;
    decidedIn: string | null;
  } | null,
): ResultValues => ({
  goalsFor: saved?.goalsFor?.toString() ?? "",
  goalsAgainst: saved?.goalsAgainst?.toString() ?? "",
  decidedIn: saved?.decidedIn ?? "REG",
});

function Score({
  name,
  rally,
  label,
  value,
  error,
}: {
  name: "goalsFor" | "goalsAgainst";
  rally?: boolean;
  label: string;
  value: string;
  error?: string | null;
}) {
  return (
    <Field label={label} error={error}>
      <input
        name={name}
        data-tour={rally ? "gd-score-fields" : undefined}
        type="number"
        inputMode="numeric"
        min={0}
        max={99}
        required
        defaultValue={value}
      />
    </Field>
  );
}

/** Our goals, theirs and how it ended; the parent form owns submit. */
export function ResultFields({
  us,
  them,
  values,
  errors = {},
  rally,
}: {
  rally?: boolean;
  us: string;
  them: string;
  values: ResultValues;
  errors?: Partial<Record<keyof ResultValues, string | null>>;
}) {
  return (
    <div className="form-grid form-grid--two">
      <Score
        name="goalsFor"
        rally={rally}
        label={us}
        value={values.goalsFor}
        error={errors.goalsFor}
      />
      <Score
        name="goalsAgainst"
        label={them}
        value={values.goalsAgainst}
        error={errors.goalsAgainst}
      />
      <Field label={RESULT_ENDED_IN} error={errors.decidedIn}>
        <select
          data-tour={rally ? "gd-score-decision" : undefined}
          name="decidedIn"
          defaultValue={values.decidedIn}
        >
          {ENDED.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </Field>
    </div>
  );
}
