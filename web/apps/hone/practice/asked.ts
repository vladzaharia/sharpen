import type { DrillChoice } from "./session";

/** A drill another page asked the plan to take. It is taken once. */
let asked: DrillChoice | undefined;

export function askPlan(choice: DrillChoice) {
  asked = choice;
}

export function askedDrill() {
  const choice = asked;
  asked = undefined;
  return choice;
}
