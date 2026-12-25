import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { officeAccess, officeAttention } from "../../../src/core/office";
import {
  dashboardQuery,
  officeHomeQuery,
  settingsQuery,
  syncHistoryQuery,
} from "../../client";
import { syncOverview } from "../../office-home";
import { useWorkspace } from "../../workspace";
import { pendingPost } from "../sharpening/session-status";
import { officeJobs, readsOf } from "./jobs";
import { fetchLeague } from "./league-changes";
import { playersQuery } from "./players-query";
import { weekGamesQuery } from "./week-games";

/** How the menu reads for its counts: seldom, and never by the clock. A write that changes one
 * invalidates its read, and the page that shows the thing polls for itself. */
export const MENU_READ = {
  staleTime: 5 * 60_000,
  refetchInterval: false,
} as const;

/** What waits for a person: the home's list and the menu's count read it from here. */
export function useOfficeJobs(enabled = true, read?: typeof MENU_READ) {
  const scope = useWorkspace();
  const { guild } = scope;
  const access = officeAccess(scope);
  const reads = enabled && !!guild && access.home;
  const home = useQuery({ ...officeHomeQuery(scope), ...read, enabled: reads });
  const history = useQuery({
    ...syncHistoryQuery(scope),
    ...read,
    enabled: reads && access.server,
  });
  const settings = useQuery({
    ...settingsQuery(guild),
    ...read,
    enabled: reads && access.server,
  });
  const setup = settings.data?.scope === "manager" ? settings.data : undefined;
  const games = useQuery({
    ...weekGamesQuery(guild),
    ...read,
    enabled: reads && access.teams,
  });
  const work = useQuery({
    ...dashboardQuery(guild),
    ...read,
    enabled: reads && access.sharpening,
  });
  const server = access.server ? home.data?.server : undefined;
  const teams = access.teams ? server?.teams : undefined;
  const sharpening = access.sharpening ? home.data?.sharpening : undefined;
  const ice = access.ice ? server?.ice : undefined;
  const due = officeAttention({
    server: server && { ...server, teams },
    sharpening,
  });
  const syncs = useMemo(
    () =>
      history.isError ? undefined : history.data && syncOverview(history.data),
    [history.data, history.isError],
  );
  const failed = syncs?.sources.some((row) => row.status === "Failed") ?? false;
  const league = useQuery({
    ...fetchLeague(guild),
    ...read,
    enabled: reads && access.teams && (!!due.held || failed),
  });
  const review = useQuery({
    ...playersQuery(guild, "", "review"),
    ...read,
    enabled: reads && access.teams,
  });
  const jobs =
    home.data && server?.modulesOn !== 0
      ? officeJobs({
          ringsUnknown: sharpening?.lowRings === null,
          unavailable: server?.unavailable ?? [],
          syncs: syncs?.sources ?? [],
          games: games.data?.games.filter((game) => game.postFailed) ?? [],
          failedPanels: due.failedPanels,
          sessions: work.data?.sessions.filter(
            (session) => pendingPost(session, Date.now() / 1000) === "failed",
          ),
          unscored: games.data?.unscored,
          noChannel: games.data?.teams.filter((team) => team.noChannel),
          held: due.held,
          changes: league.data?.held,
          likely: games.data?.likely,
          review: review.data?.players.map((row) =>
            [row.name, row.number].filter(Boolean).join(" "),
          ),
          requests: due.requests,
          asked: work.data?.requests,
          lowRings: due.lowRings ?? 0,
          unfinished: setup?.paused
            ? []
            : (setup?.setupModules ?? []).flatMap((module) => {
                const steps = setup?.setupLeft?.[module];
                return steps ? [{ module, steps }] : [];
              }),
          noTeams: teams?.count === 0,
          noSessions:
            !!work.data &&
            !work.data.sessions.length &&
            sharpening?.completed === 0,
          noRinks: ice?.rinks === null,
        })
      : [];
  const answered = readsOf([
    access.server && history,
    access.server && settings,
    access.teams && games,
    access.sharpening && work,
  ]);
  // A read that can still add a job: nothing is counted before it answers.
  const counting =
    !home.data ||
    answered === "reading" ||
    (reads && access.teams && review.isLoading) ||
    league.isLoading;
  return {
    home,
    history,
    settings,
    games,
    work,
    league,
    review,
    server,
    teams,
    sharpening,
    syncs,
    jobs,
    answered,
    counting,
  };
}
