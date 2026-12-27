import { RESULT_SCORE_RANGE } from "../../src/copy";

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

const SCORE = /^\d{1,2}$/;

/** The field that is wrong and why, by the server's own rule; null when the score can be sent. */
export function resultProblem(values: ResultValues) {
  for (const field of ["goalsFor", "goalsAgainst"] as const)
    if (!SCORE.test(values[field]))
      return { field, message: RESULT_SCORE_RANGE };
  return null;
}
