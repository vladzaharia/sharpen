import { queryOptions } from "@tanstack/react-query";
import { LEAGUE_NONE } from "../../../../src/copy";
import type { TeamCandidate } from "../../../../src/stick-puck/types";
import type { LeagueSourceView } from "../../../../src/team/league/source-view";
import type { companyNames } from "../../../../src/team/rink/company-names";
import type { rinkView } from "../../../../src/team/rink/link";
import type { RulebookSettings } from "../../../../src/team/rules/books/settings";
import { get, workspaceKey } from "../../../client";

export type LeagueSources = LeagueSourceView & {
  csrf: string;
  rulebooks: RulebookSettings;
};
export type LeagueTeam = LeagueSourceView["teams"][number];

/** `GET /api/team/league-source`: the sources a manager may choose and each team's choice. */
export const leagueSourcesQuery = (guild: string) =>
  queryOptions({
    queryKey: [...workspaceKey(guild), "team-league-source"],
    queryFn: ({ signal }) =>
      get<LeagueSources>("/api/team/league-source", { guild, signal }),
  });

/** The reader's words for what a team stores: the league's name, or None. */
export const sourceName = (data: LeagueSourceView, id: string) =>
  [...data.sources, ...(data.linkSource ? [data.linkSource] : [])].find(
    (source) => source.id === id,
  )?.name ?? LEAGUE_NONE;

export type RinkSchedule = ReturnType<typeof rinkView> & {
  names: ReturnType<typeof companyNames>;
  csrf: string;
};
export type FoundTeam = TeamCandidate;

/** `GET /api/team/rink`: a team's rink links, the candidates its last look-ups kept, and the rinks it can look at. */
export const rinkScheduleQuery = (guild: string, team: string) =>
  queryOptions({
    queryKey: [...workspaceKey(guild), "team-rink", team],
    queryFn: ({ signal }) =>
      get<RinkSchedule>("/api/team/rink", {
        guild,
        values: { team },
        signal,
      }),
  });
