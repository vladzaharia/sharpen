import { createContext, useContext, useLayoutEffect } from "react";
import type { Job } from "../../../src/shell/jobs";
import { idle, type RallyJob, type Roll } from "./jobs";

/** What a page of Rally adds to what every page tells the frame. */
export type RallyTold = {
  /** What the home page of this team has to do, for Next in the menu and the bar. It stays on every page. */
  todo?: { team: string; jobs: Job[] };
  /** Team events to come, once their page was read. */
  events?: { team: string; coming: number };
  /** People of this team who are suspended, once that page was read. */
  suspended?: { team: string; count: number };
  /** The roll call of the game it shows. */
  roll?: { game: string } & Omit<Roll, "missing">;
  /** The alerts of the game shown, for the bell in the header. */
  alerts?: { count: number; open(): void };
};
export const RallyTells = createContext<(told: Partial<RallyTold>) => void>(
  () => {},
);

/** Told again only when what the frame shows of it has changed. */
export function useToldJobs(
  team: string,
  /** Not told while they are not known: an empty list would count every job as done. */
  jobs: RallyJob[] | undefined,
  roll?: RallyTold["roll"],
) {
  const tell = useContext(RallyTells);
  const told = JSON.stringify({
    todo: jobs && {
      team,
      // Only what a person can do is counted.
      jobs: jobs
        .filter((job) => !idle(job))
        .map(({ id, place, rank, until, pinned }) => ({
          id,
          place,
          rank,
          until,
          pinned,
        })),
    },
    roll: roll && {
      game: roll.game,
      here: roll.here,
      late: roll.late,
      total: roll.total,
    },
  } satisfies Partial<RallyTold>);
  useLayoutEffect(() => {
    tell({ todo: undefined, roll: undefined, ...JSON.parse(told) });
  }, [told, tell]);
}
