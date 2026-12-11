import type {
  LeagueDivisionRecord,
  PageKind,
} from "../src/team/league/provider";
import type { LeagueSource, Need } from "../src/team/league/source";
import type { Cadence } from "../src/team/league/sources";
import { SOURCE_RUNTIMES } from "../src/team/league/sources/runtimes";

/** The divisions of the fake league, strongest first. */
export const LADDER = ["A", "B", "C", "D"];
export const WEEK = 7 * 24 * 3600 * 1000;

/** A source with a division read: one page per division; its body is the page's record as JSON, with `next` for later pages. */
export const divisionFake = {
  id: "divfake",
  name: "Division fake",
  cadence: {
    refresh: { every: "week", weekday: 1, hour: 6 },
    preGame: { before: 6 * 3600, when: "uncovered" },
    postGame: { after: [3] },
  } satisfies Cadence,
  divisionStats: true,
  // Nearest first; a tie goes to the stronger division.
  divisionNeighbours: (division: string) => {
    const at = LADDER.indexOf(division);
    return LADDER.filter((d) => d !== division).sort(
      (a, b) =>
        Math.abs(LADDER.indexOf(a) - at) - Math.abs(LADDER.indexOf(b) - at) ||
        LADDER.indexOf(a) - LADDER.indexOf(b),
    );
  },
  divisionRank: (division: string) => {
    const at = LADDER.indexOf(division);
    return at < 0 ? undefined : at;
  },
  feed: {
    kinds: ["division", "robots"] as PageKind[],
    schedule: [] as PageKind[],
    leagueWide: [] as PageKind[],
    neverFetched: () => false,
    samples: { division: "/division/1" },
  },
  jobsFor(need: Need) {
    if (need.kind !== "division") return [];
    return [{ kind: "division-stats", key: "any", cls: 1 }];
  },
  pageOf: () => ({ page: "division", leagueWide: false }),
  request: async (job: {
    payload: { divisionRef?: string; week?: string };
  }) => ({
    key: `division:${job.payload.divisionRef}:${job.payload.week}`,
    url: `https://league.test/division/${job.payload.divisionRef}`,
    page: "division",
    accept: "json",
    ttlMs: WEEK,
    maxBytes: 100000,
  }),
  parse: (
    job: { payload: { divisionRef?: string } },
    response: { body: string },
  ) => {
    const { next, ...record } = JSON.parse(response.body);
    return {
      batch: {
        coverage: { season: "77", complete: true },
        warnings: [],
        division: {
          divisionRef: job.payload.divisionRef,
          ...record,
        } as LeagueDivisionRecord,
      },
      next: next?.map((part: string) => ({
        kind: "division-stats",
        key: "any",
        part,
        cls: 1,
      })),
    };
  },
  notFound: () => null,
} as unknown as LeagueSource;

/** Puts the fake in the registry; returns what takes it out again. */
export function registerDivisionFake() {
  const runtimes = SOURCE_RUNTIMES as Record<string, LeagueSource>;
  runtimes[divisionFake.id] = divisionFake;
  return () => {
    delete runtimes[divisionFake.id];
  };
}
