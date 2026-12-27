import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import type { gamedayDiscipline } from "../../../src/team/gameday-captain";
import type {
  GamedayCalendar,
  GamedayHome,
  GamedayPlayers,
} from "../../../src/team/gameday-home";
import { ApiError, get, workspaceKey } from "../../client";
import { LIVE_POLL_MS } from "../../poll";
import { roomRefresh } from "../../rinks/room";
import {
  clockForRead,
  type ServerClock,
  sessionClockTime,
} from "../../session-clock";
import {
  type AnnouncementVersion,
  applyDismissals,
} from "../announcement-notices";
import type { CalendarRange } from "../calendar/model";
import { applyPoll, type Game, type Today, type Viewer } from "./ops";

export const retryRead = (count: number, error: Error) =>
  !(error instanceof ApiError) && count < 1;

/** `words` name what is missing: a server that broke only says that it did. */
export const readFailure = (error: unknown, online: boolean, words?: string) =>
  online && error instanceof ApiError && error.status !== 0
    ? words && error.status >= 500
      ? new Error(words)
      : error
    : new Error("You are offline.");

export const todayKey = (guild: string) => [
  ...workspaceKey(guild),
  "gameday-today",
];

/** The team's players, as its page of players lists them. */
export function playersQuery(guild: string, team: string) {
  return queryOptions({
    queryKey: [...todayKey(guild), "players", team],
    queryFn: ({ signal }) =>
      get<GamedayPlayers & Pick<Today, "guildId" | "viewer">>(
        "/api/gameday/players",
        { guild, values: { team }, signal },
      ),
  });
}

export function todayQuery(guild: string) {
  return queryOptions({
    queryKey: todayKey(guild),
    queryFn: (query) =>
      get<Today>("/api/gameday/today", { guild, signal: query.signal }).then(
        clockForRead(query),
      ),
    retry: retryRead,
  });
}

/** For what opens beside a page: it reads on arrival only where nothing else is reading. */
export const unwatched = (query: { getObserversCount(): number }) =>
  query.getObserversCount() <= 1 && "always";

/**
 * The one place Home and the team views read the day's games, the teams and the viewer.
 * When the read changes shape, this is the file that changes.
 */
export function useToday(guild: string, enabled = true) {
  return useQuery({
    ...todayQuery(guild),
    enabled,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
  });
}

export type CalendarRead = GamedayCalendar &
  Pick<Game, "timeZone" | "csrf" | "viewer" | "guildId" | "serverClock">;

/** Every read of a team's calendar by this reader, whatever its dates. */
export const calendarKey = (guild: string, team: string, viewer: Viewer) => [
  ...todayKey(guild),
  "calendar",
  team,
  viewer.discordId,
  viewer.personId,
];

/** Home is intentionally short. Calendar reads every game in the selected club dates. */
export function useCalendarGames(
  guild: string,
  team: string,
  viewer: Viewer,
  { from, to }: Pick<CalendarRange, "from" | "to">,
  openGame?: string,
) {
  return useQuery({
    queryKey: [...calendarKey(guild, team, viewer), from, to],
    queryFn: async (query) => {
      const stamp = clockForRead(query);
      const data = await get<CalendarRead>("/api/gameday/calendar", {
        guild,
        values: { team, from, to },
        signal: query.signal,
      });
      if (
        data.guildId !== guild ||
        data.team.id !== team ||
        data.viewer.discordId !== viewer.discordId ||
        data.viewer.personId !== viewer.personId
      )
        throw new ApiError("Sign in again.", 401);
      return stamp(data);
    },
    refetchInterval: ({ state }) =>
      openGame && !state.error
        ? roomRefresh(
            state.data?.games.find((game) => game.id === openGame)?.room,
          )
        : false,
    // Revisiting a cached month on the same observer still needs a new grant.
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    retry: retryRead,
  });
}

export type Home = GamedayHome &
  Pick<Game, "timeZone" | "csrf" | "viewer" | "guildId" | "serverClock">;

/** One team's Home: today's game, the upcoming ones and the games called off. Refreshed with the day's games. */
export function useHome(
  guild: string,
  team: string | undefined,
  poll = false,
  beside = false,
) {
  const client = useQueryClient();
  return useQuery({
    queryKey: [...todayKey(guild), "home", team],
    queryFn: async (query) => {
      const { signal } = query;
      const stamp = clockForRead(query);
      const read = await get<Home>("/api/gameday/home", {
        guild,
        values: { team: team ?? "" },
        signal,
      });
      const home = stamp({
        ...read,
        now: read.today?.now ?? read.now,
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
            fromHome: true,
            csrf,
            timeZone,
            viewer,
            guildId,
            serverClock: home.serverClock,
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
    meta: { team: (shown) => (shown ? team : undefined) },
    refetchOnMount: beside ? unwatched : "always",
    refetchOnWindowFocus: "always",
    refetchInterval: ({ state }) => {
      if (!poll || !state.data) return false;
      if (state.data.today) return LIVE_POLL_MS;
      // An off-day can become a game day while Home is still open.
      const localMs = Date.now();
      const { wakeAtMs } = sessionClockTime(
        [],
        localMs,
        state.data.timeZone,
        state.data.serverClock,
      );
      return Math.max(1000, wakeAtMs - localMs);
    },
    refetchIntervalInBackground: false,
    retry: retryRead,
  });
}

export type TeamDiscipline = ReturnType<typeof gamedayDiscipline> & {
  csrf: string;
  viewer?: { discordId?: string | null };
  timeZone: string;
  serverClock?: ServerClock;
};

export function disciplineQuery(guild: string, team: string) {
  return queryOptions({
    queryKey: [...todayKey(guild), "discipline", team],
    queryFn: (query) =>
      get<TeamDiscipline>("/api/gameday/discipline", {
        guild,
        values: { team },
        signal: query.signal,
      }).then(clockForRead(query)),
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
    refetchOnMount: fromHome ? false : "always",
    refetchOnWindowFocus: fromHome ? false : "always",
    queryKey: key,
    meta: { team: (shown) => (shown as Game | undefined)?.teamId },
    queryFn: async (query) => {
      const { signal } = query;
      const stamp = clockForRead(query);
      const asked = client.getQueryData<Game>(key);
      const next = await get<
        | Game
        | {
            unchanged: true;
            dismissedAnnouncements?: AnnouncementVersion[];
            revision: number;
            now: number;
            csrf: string;
            viewer: Viewer;
          }
      >("/api/gameday/game", {
        guild,
        // The Home cache lacks the extra fields in a direct game read.
        values: {
          id,
          ...(asked && !asked.fromHome
            ? { since: asked.revision, audience: asked.audience }
            : {}),
        },
        signal,
      });
      // Read again: a save may have patched the cache while the poll was out.
      const before = client.getQueryData<Game>(key);
      if ("unchanged" in next) {
        // A cleared session must never restore the previous viewer's snapshot.
        if (
          !before ||
          before.viewer.discordId !== next.viewer.discordId ||
          before.viewer.personId !== next.viewer.personId ||
          before.id !== id ||
          before.guildId !== guild
        )
          throw new ApiError("Couldn’t load the game", 409);
        const game = {
          ...before,
          csrf: next.csrf,
          viewer: next.viewer,
          announcements: applyDismissals(
            before.announcements,
            next.dismissedAnnouncements,
          ),
        };
        // An old Worker may omit the time. Never stamp a cached snapshot again.
        return Number.isFinite(next.now)
          ? stamp({ ...game, now: next.now })
          : game;
      }
      return applyPoll(before, stamp(next));
    },
    // The poll stops with the tab; going offline or hidden costs nothing.
    refetchInterval: poll ? LIVE_POLL_MS : false,
    refetchIntervalInBackground: false,
    retry: retryRead,
  });
}
