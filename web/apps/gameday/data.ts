import { Temporal } from "@js-temporal/polyfill";
import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import type { gamedayDiscipline } from "../../../src/team/gameday-captain";
import type { GamedayHome } from "../../../src/team/gameday-home";
import { ApiError, get, workspaceKey } from "../../client";
import { loadToday, todayKey } from "./game-actions";
import { applyPoll, type Game, type Viewer } from "./ops";

export const retryRead = (count: number, error: Error) =>
  !(error instanceof ApiError) && count < 1;

export const readFailure = (error: unknown, online: boolean) =>
  online && error instanceof ApiError && error.status !== 0
    ? error
    : new Error("You are offline.");

/**
 * The one place Home and the team views read the day's games, the teams and the viewer.
 * When the read changes shape, this is the file that changes.
 */
export function useToday(guild: string, enabled = true) {
  return useQuery({
    queryKey: todayKey(guild),
    queryFn: ({ signal }) => loadToday(guild, signal),
    enabled,
    refetchOnMount: "always",
    retry: retryRead,
  });
}

export type Home = GamedayHome &
  Pick<Game, "timeZone" | "csrf" | "viewer" | "guildId">;

/** One team's Home: today's game, the upcoming ones and the games called off. Refreshed with the day's games. */
export function useHome(guild: string, team: string | undefined, poll = false) {
  const client = useQueryClient();
  return useQuery({
    queryKey: [...todayKey(guild), "home", team],
    queryFn: async ({ signal }) => {
      const home = await get<Home>("/api/gameday/home", {
        guild,
        values: { team: team ?? "" },
        signal,
      });
      // Home already carries a full, authorized game. Feed the very same cache
      // that stamps actions and reconciles saved versions on a direct game link.
      const { today, csrf, timeZone, viewer, guildId } = home;
      if (
        poll &&
        today &&
        !signal.aborted &&
        today.teamId === team &&
        guildId === guild
      ) {
        client.setQueryData<Game>(gameKey(guild, today.id), (before) => {
          const next = {
            ...today,
            csrf,
            timeZone,
            viewer,
            guildId,
            receivedAt: Date.now(),
          };
          if (
            !before ||
            before.viewer.discordId !== viewer.discordId ||
            before.teamId !== team
          )
            return next;
          if (before.revision > next.revision) return before;
          return applyPoll(before, next);
        });
      }
      return home;
    },
    enabled: Boolean(team),
    refetchOnMount: "always",
    refetchInterval: ({ state }) => {
      if (!poll || !state.data) return false;
      if (state.data.today) return 10_000;
      // An off-day can become a game day while Home is still open.
      const local = Temporal.Now.zonedDateTimeISO(state.data.timeZone);
      const next = local.add({ days: 1 }).startOfDay();
      return Math.max(1000, next.epochMilliseconds - local.epochMilliseconds);
    },
    refetchIntervalInBackground: false,
    retry: retryRead,
  });
}

export type TeamDiscipline = ReturnType<typeof gamedayDiscipline> & {
  csrf: string;
  viewer?: { discordId?: string | null };
};

export function disciplineQuery(guild: string, team: string) {
  return queryOptions({
    queryKey: [...todayKey(guild), "discipline", team],
    queryFn: ({ signal }) =>
      get<TeamDiscipline>("/api/gameday/discipline", {
        guild,
        values: { team },
        signal,
      }),
    retry: retryRead,
  });
}

export const gameKey = (guild: string, id: string) => [
  ...workspaceKey(guild),
  "gameday-game",
  id,
];

/** The game's waitlist read; under the game's key, so a saved op that refreshes the game refreshes it too. */
export const waitlistKey = (guild: string, id: string) => [
  ...gameKey(guild, id),
  "waitlist",
];

/** A game link may name a game outside Home's limited list. */
export function useGameRead(
  guild: string,
  id: string | undefined,
  poll = false,
  fromHome = false,
) {
  const client = useQueryClient();
  const key = gameKey(guild, id ?? "");
  return useQuery({
    enabled: Boolean(id),
    refetchOnMount: !fromHome,
    refetchOnWindowFocus: !fromHome,
    queryKey: key,
    queryFn: async ({ signal }) => {
      const asked = client.getQueryData<Game>(key);
      const next = await get<
        | Game
        | { unchanged: true; revision: number; csrf: string; viewer: Viewer }
      >("/api/gameday/game", {
        guild,
        values: { id, ...(asked ? { since: asked.revision } : {}) },
        signal,
      });
      // Read again: a save may have patched the cache while the poll was out.
      const before = client.getQueryData<Game>(key);
      if ("unchanged" in next) {
        // A cleared session must never restore the previous viewer's snapshot.
        if (!before || before.viewer.discordId !== next.viewer.discordId)
          throw new ApiError("Couldn’t load the game.", 409);
        return { ...before, csrf: next.csrf, viewer: next.viewer };
      }
      return applyPoll(before, { ...next, receivedAt: Date.now() });
    },
    // The poll stops with the tab; going offline or hidden costs nothing.
    refetchInterval: poll ? 10_000 : false,
    refetchIntervalInBackground: false,
    retry: retryRead,
  });
}
