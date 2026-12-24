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

export const peopleQuery = (guild: string, asked: Record<string, string>) =>
  queryOptions({
    // The team's writes refresh this list with the roster it is drawn beside.
    queryKey: [...workspaceKey(guild), "team-players", "people", asked],
    queryFn: ({ signal }) =>
      get<PeopleList>("/api/people", { guild, values: asked, signal }),
  });
