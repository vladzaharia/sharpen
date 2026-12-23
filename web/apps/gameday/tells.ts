import { createContext, useContext, useLayoutEffect } from "react";
import type { Job } from "../../../src/shell/jobs";
import type { Home } from "./data";
import type { Roll } from "./jobs";

/** What a page of Rally adds to what every page tells the frame. */
export type RallyTold = {
  /** Read by the home page. */
  counts?: Pick<Home, "players" | "subs"> & { week: number };
  /** What the home page of this team has to do, for Next in the menu and the bar. It stays on every page. */
  todo?: { team: string; jobs: Job[] };
  /** The record of this team. It stays on every page. */
  record?: { team: string; record: string | null };
  /** The roll call of the game it shows. */
  roll?: { game: string } & Pick<Roll, "here" | "total">;
  /** The alerts of the game shown, for the bell in the header. */
  alerts?: { count: number; open(): void };
};
export const RallyTells = createContext<(told: Partial<RallyTold>) => void>(
  () => {},
);

/** Told again only when what the frame shows of it has changed. */
export function useToldJobs(
  team: string,
  jobs: Job[],
  roll?: RallyTold["roll"],
) {
  const tell = useContext(RallyTells);
  const told = JSON.stringify({
    todo: {
      team,
      jobs: jobs.map(({ id, place, rank, until, pinned }) => ({
        id,
        place,
        rank,
        until,
        pinned,
      })),
    },
    roll: roll && { game: roll.game, here: roll.here, total: roll.total },
  } satisfies Partial<RallyTold>);
  useLayoutEffect(() => {
    tell({ todo: undefined, roll: undefined, ...JSON.parse(told) });
  }, [told, tell]);
}
