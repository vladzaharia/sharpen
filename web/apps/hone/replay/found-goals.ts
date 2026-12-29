import {
  type ReplayGoal,
  validGoals,
} from "../../../../src/team/coaching/replay-goals";
import type { ReadReplay } from "./context";
import { askAgain, refused } from "./route-load";

/** Asks for the goals of a game's film. The film does not wait for them, and is whole without them. */
export function askGoals(
  id: string,
  load: ReadReplay,
  seconds: number,
  signal: AbortSignal,
  show: (goals: ReplayGoal[]) => void,
) {
  let tries = 0;
  const ask = () =>
    void load(id, { goals: 1 }, signal)
      .then(async (r) => {
        const goals: unknown = r.ok ? await r.json() : undefined;
        if (signal.aborted) return;
        if (!validGoals(goals, seconds)) throw Error();
        show(goals);
      })
      .catch((error) => {
        if (!signal.aborted && !refused(error)) askAgain(signal, tries++, ask);
      });
  ask();
}
