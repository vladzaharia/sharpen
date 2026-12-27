/** Record and side in, team rows out. The reader of the whole team's figures
 * (`record/scout.ts`) takes this place when the two branches join. */
import type { Clock, Play, PuckMinute, Tally } from "./record/form";

export type ScoutRow = {
  id: string;
  name: string;
  value: string;
  rests: string;
};
export type ScoutRecord = {
  tally: Tally;
  clock: Clock | null;
  plays: readonly Pick<Play, "kind" | "side" | "from">[];
  puck: readonly PuckMinute[];
};

export const scout = (_record: ScoutRecord, _side: "a" | "b"): ScoutRow[] => [];
