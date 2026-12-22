import { createContext, useContext } from "react";
import type { BlockProps } from "../../../../packages/ui/src";
import type { Paint } from "../../../../packages/ui/src/paint";
import type { PlayerGameRow, PlayerHome, PlayerMe, Read } from "../api";
import type { Ahead, OfferJob, StrideJob, SubJob } from "../jobs";

/** When to leave and be home, in epoch seconds. Only the phone app plans trips. */
export type Trip = {
  leave: number;
  arrive: number;
  dress?: number;
  back?: number;
};
export type Home = {
  data: Read<PlayerHome>;
  me?: PlayerMe;
  now: number;
  ahead: Ahead[];
  tripOf(game: PlayerGameRow): Trip | undefined;
  /** Holds a job that ended before the person's eyes. Null puts it away. */
  keep(id: string, job: SubJob | OfferJob | null): void;
};
const HomeContext = createContext<Home | null>(null);
export const HomeProvider = HomeContext.Provider;
export function useHome() {
  const home = useContext(HomeContext);
  if (!home) throw new Error("Outside of Next");
  return home;
}

/** What a job looks like: its paint and its two lines. The body is a component of its own. */
export type Look = Pick<BlockProps, "shut" | "opened"> & { paint: Paint };
export type JobOf<Kind extends StrideJob["kind"]> = Extract<
  StrideJob,
  { kind: Kind }
>;
