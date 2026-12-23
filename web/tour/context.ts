import { createContext, useContext, useLayoutEffect } from "react";
import type { TourDescriptor } from "../../src/core/tours";

/** A page can trim a job to the steps its data supports. An empty list hides
 * this job. A changed subject ends a running tour rather than following a
 * replacement player, reservation or game. The subject never leaves the page. */
export type TourPlan = {
  steps?: readonly string[];
  subject?: string;
  /** A Stride reply guide uses this game to verify its team on the server. */
  game?: string;
  /** The page that holds these steps, from a page that names its record and leads there. Only a
   * chosen tour goes. */
  lead?: { to: string; search?: Record<string, string> };
  /** False suppresses invitations only. The chooser stays available. */
  offer?: boolean;
};

type Controls = {
  items: readonly TourDescriptor[];
  start: (tour: TourDescriptor) => void;
};
export const TourContext = createContext<Controls | null>(null);
export const useTours = () => useContext(TourContext);

type Bindings = {
  register: (id: string, plan: TourPlan) => () => void;
  identifyTeam: (id: string) => () => void;
};
export const TourBindings = createContext<Bindings | null>(null);

export function useTourPlan(id: string, plan?: TourPlan) {
  const bindings = useContext(TourBindings);
  // Pages can pass inline arrays. Identical contents keep the active step.
  const value = JSON.stringify(plan);
  useLayoutEffect(() => {
    if (bindings && value) return bindings.register(id, JSON.parse(value));
  }, [bindings, id, value]);
}

/** Only Rally's verified selected team can scope its available jobs. */
export function useTourTeam(id?: string) {
  const bindings = useContext(TourBindings);
  useLayoutEffect(() => {
    if (bindings && id) return bindings.identifyTeam(id);
  }, [bindings, id]);
}
