import type { LoadUnit, Movement } from "./away/workout";
import type { Point } from "./motion";

/** Only these cues go to the wrist. Keep the recipe for the private log on iPhone. */
export type RouteMark = {
  points: Point[];
  read: Point;
  exit?: 1 | 2;
  label: string;
  role: "lead" | "partner" | "goalie" | "opponent" | "puck";
};
export type RinkMap = {
  crop: [number, number, number, number];
  cones?: Point[];
  routes: RouteMark[];
  beats: string[];
};
export type WatchCard = {
  title: string;
  setup: string;
  cue: string;
  steps: string[];
  /** Where the steps after the setup begin, then where the finish does. */
  starts?: number[];
  map?: RinkMap;
  eachSide?: boolean;
};
export type Interval = {
  card: number;
  target: string;
  seconds: number;
  rest: number;
};
export type WatchRecipe =
  | { kind: "hockey"; drills: number[]; counts: number[]; goalie: boolean }
  | {
      kind: "strength";
      name?: string;
      saved?: string;
      lines: Omit<Movement, "note">[];
    };
export type WatchOffer = {
  title: string;
  cards: WatchCard[];
  intervals: Interval[];
  recipe: WatchRecipe;
  unit?: LoadUnit;
};
export type TrainingRequest = {
  member: string;
  plus: boolean;
  offer?: WatchOffer;
  acknowledge?: string;
};
/** Unix seconds. One completed interval is one drill or one working, warm-up or drop set. */
export type WatchResult = {
  id: string;
  recipe: WatchRecipe;
  started: number;
  at: number;
  done: number;
  pauses: [number, number][];
};
export type WatchChange = { op: "watch"; result: WatchResult };
export const watchWindow = 3 * 86400;
