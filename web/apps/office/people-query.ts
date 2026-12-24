import { queryOptions } from "@tanstack/react-query";
import type { PeopleRow, PeopleShow } from "../../../src/people";
import { get, workspaceKey } from "../../client";

export type PeopleList = {
  people: PeopleRow[];
  total: number;
  all: number;
  everybody: number;
  noTeam: number;
  offset: number;
  counts: Partial<Record<PeopleShow, number>>;
  teams: { id: string; name: string; count: number }[];
  /** Strong suggestions nothing contests. */
  matches: number;
  halves: { discord: boolean; league: boolean };
  sync: { completedAt: number | null; count: number; error?: string } | null;
  timeZone: string;
  csrf: string;
  guildId: string;
};

/** What one read returns. */
export const PEOPLE_PAGE = 100;
/** An address cannot ask for more pages than a server has members. */
const MOST_PAGES = 100;

/** Every page up to the offset asked, as one list. The first page's total bounds how many are
 * read, whatever the address says. */
export const peopleQuery = (guild: string, asked: Record<string, string>) =>
  queryOptions({
    // The team's writes refresh this list with the roster it is drawn beside.
    queryKey: [...workspaceKey(guild), "team-players", "people", asked],
    queryFn: async ({ signal }) => {
      const last = Math.min(
        Math.floor((Number(asked.offset) || 0) / PEOPLE_PAGE),
        MOST_PAGES - 1,
      );
      const read = (page: number) =>
        get<PeopleList>("/api/people", {
          guild,
          values: { ...asked, offset: String(page * PEOPLE_PAGE) },
          signal,
        });
      const first = await read(0);
      const end = Math.min(last, Math.ceil(first.total / PEOPLE_PAGE) - 1);
      const later = await Promise.all(
        Array.from({ length: Math.max(0, end) }, (_, page) => read(page + 1)),
      );
      const pages = [first, ...later];
      return {
        ...(later.at(-1) ?? first),
        people: pages.flatMap((one) => one.people),
      };
    },
  });
