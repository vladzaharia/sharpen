import type { ExerciseId } from "../../training/away/catalog";
import data from "./steps.json";

/** A written list of what to work on. The order is our first guess; film may
 * later move the numbers, under a higher version and the same shape. */
export type Place = "forward" | "defense" | "goalie";
export type LinkOrder = "first" | "next" | "maintain";
export type StepLink = {
  people: number;
  order: LinkOrder;
  source: "ours";
} & ({ kind: "drill"; id: string } | { kind: "exercise"; id: ExerciseId });
export type Step = {
  id: string;
  name: string;
  /** A step without a place is not suggested to that place. */
  order: Partial<Record<Place, number>>;
  group: string;
  /** "never" is only ever suggested: nothing may say we saw it. */
  seen: "positions" | "stand-in" | "puck" | "never";
  cue: string;
  question: string;
  /** The starting skill this step takes over, so a saved pick still counts. */
  was?: string;
  links: StepLink[];
};
export type StepList = { version: number; steps: readonly Step[] };

export const stepList = data as unknown as StepList;
