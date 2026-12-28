import { useQuery } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect } from "react";
import { ApiError } from "../../client";
import {
  gamesOf,
  inGoal,
  lineFrom,
  lineOf,
  thisSeason,
} from "../../parts/season/log";
import { thisNamed } from "../../parts/season/top";
import type { Search } from "../../router";
import { playerPaths } from "../../routes";
import { useCurrentPage } from "../../use-current-page";
import { scopedSearch, useWorkspace } from "../../workspace";
import { gamesQuery, type PlayerMe, type Read } from "./api";
import { gamesParams } from "./game-search";

/** The team and the season that were picked, and where a tab leads with them. */
export function useSeasonPlace() {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false }) as Search;
  const navigate = useNavigate();
  const { team, season } = gamesParams({ ...search, segment: "leaders" });
  const go = (values: Search, replace = false) =>
    void navigate({
      to: playerPaths.profile,
      search: scopedSearch(search, guild, values),
      replace,
      resetScroll: false,
    });
  return { guild, search, team, season, view: search.view, go, navigate };
}

/** My season as the card tells it: the sums the server keeps, and a bar for every game. */
export function useMySeason(
  person: Read<PlayerMe> | undefined,
  wanted: { team?: string; season?: string },
) {
  const { guild, go, view } = useSeasonPlace();
  const isCurrent = useCurrentPage();
  // An old link may name a team that was left since.
  const team = person?.teams.some(({ id }) => id === wanted.team)
    ? wanted.team
    : undefined;
  const { season } = wanted;
  const results = useQuery({
    ...gamesQuery(guild, {
      segment: "results",
      ...(team && { team }),
      ...(season && { season }),
    }),
    enabled: !!person?.personId,
  });
  const { data, error } = results;
  const lost =
    !!season &&
    ((error instanceof ApiError && error.status === 400) ||
      (!!data && !data.seasons?.some(({ id }) => id === season)));
  // biome-ignore lint/correctness/useExhaustiveDependencies: once for a season that is gone
  useEffect(() => {
    if (lost && isCurrent()) go({ ...(team && { team }), view }, true);
  }, [lost]);
  const seasons = data?.seasons ?? [];
  const older = !!season && season !== seasons[0]?.id;
  const stats = (person?.stats ?? []).filter(
    ({ teamId }) => !team || teamId === team,
  );
  const played = gamesOf(data?.games ?? [], person?.personId);
  const games = older ? played : thisSeason(played, stats);
  const line = older ? lineFrom(games) : lineOf(stats, team);
  const called = thisNamed(seasons);
  const shown = season ?? seasons[0]?.id;
  return {
    team,
    seasons: called,
    season: older ? season : undefined,
    name: called.find(({ id }) => id === shown)?.name,
    /** By its own name, for what is shared and outlives the season. */
    ownName: seasons.find(({ id }) => id === shown)?.name,
    games,
    onFilm: data?.onFilm,
    line,
    stats,
    goalie: !!line && !!person && inGoal(person.kind, line),
    /** Which games there were is not known yet. */
    waiting: results.isLoading || lost,
    /** An older season that could not be read: not the same as one without games. */
    unread: older && !data && !results.isLoading,
    error: lost ? null : error,
    retry: () => void results.refetch(),
  };
}
export type MySeason = ReturnType<typeof useMySeason>;
