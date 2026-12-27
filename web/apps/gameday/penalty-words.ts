import { PENALTY_CLASS_NAMES } from "../../../src/copy";
import type { PenaltyLine } from "../../../src/team/penalty-view";

export const PERIOD_WORDS: Record<string, string> = {
  "1": "1st period",
  "2": "2nd period",
  "3": "3rd period",
  OT: "Overtime",
};

export type Called = Pick<
  PenaltyLine,
  "infraction" | "minutes" | "period" | "clock"
> & { class: string };

const className = (row: Called) =>
  row.class === "unknown"
    ? null
    : (PENALTY_CLASS_NAMES[row.class as keyof typeof PENALTY_CLASS_NAMES] ??
      row.class);

/** What it was for. Without a word for it, its class says it. */
export const callOf = (row: Called) => row.infraction || className(row) || "";

/** "Minor, 2nd period, 5:18": the rest of it, in words. */
export const restOf = (row: Called) =>
  [
    row.infraction && className(row),
    row.period && (PERIOD_WORDS[row.period] ?? `Period ${row.period}`),
    row.clock,
  ]
    .filter(Boolean)
    .join(", ");

/** The whole of it in one sentence, for a question about it. */
export const penaltyWords = (row: Called) =>
  [callOf(row), restOf(row), row.minutes === null ? null : `${row.minutes} min`]
    .filter(Boolean)
    .join(", ");
