import { queryOptions, useQuery } from "@tanstack/react-query";
import { clock, gameDateTime } from "../../../src/core/game-clock";
import type { TeamPage } from "../../../src/team/page";
import { DEFAULT_TIMEZONE } from "../../../src/zones";
import { ApiError, get, workspaceKey } from "../../client";
import type { MessagesData } from "../../team/messages";
import { useWorkspace } from "../../workspace";
import { weekday } from "../calendar/dates";
import type { WeekGame } from "./week";
import { weekGamesQuery } from "./week-games";

export type TeamData = TeamPage & {
  csrf: string;
  guildId?: string;
  timeZone?: string;
  messages: MessagesData | null;
};

export type Act = (payload: {
  action: string;
  [key: string]: unknown;
}) => Promise<void>;

/** The first coming game of each team. The answer holds them in order. */
export function useNextGames(on: boolean) {
  const { guild } = useWorkspace();
  const { data } = useQuery({ ...weekGamesQuery(guild), enabled: on });
  const next = new Map<string, WeekGame>();
  for (const game of data?.games ?? [])
    if (!next.has(game.teamId)) next.set(game.teamId, game);
  return data && next;
}

/** "Thu 9:30 PM", or with the date when it is more than six days off. */
export function gameTime(startsAt: number, timeZone = DEFAULT_TIMEZONE) {
  const at = gameDateTime(startsAt, timeZone).toPlainDate();
  const today = gameDateTime(Date.now() / 1000, timeZone).toPlainDate();
  const far = today.until(at).days > 6;
  const day = far
    ? at.toLocaleString("en-US", { month: "short", day: "numeric" })
    : weekday(at);
  return `${day} ${clock(startsAt, timeZone)}`;
}

/** One team with its members, read by the team page and by a person's pane. */
export const teamQuery = (guild: string, teamId: string) =>
  queryOptions({
    queryKey: [...workspaceKey(guild), "team", teamId],
    queryFn: async ({ signal }) => {
      const page = await get<TeamData>("/api/team/team", {
        guild,
        values: { id: teamId },
        signal,
      });
      if (page.team.id !== teamId || (page.guildId && page.guildId !== guild))
        throw new Error("Team unavailable.");
      return page;
    },
    retry: (count, error) =>
      !(error instanceof ApiError && error.status < 500) && count < 2,
  });
