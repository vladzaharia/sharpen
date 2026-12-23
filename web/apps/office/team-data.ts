import { useQuery } from "@tanstack/react-query";
import { clock, gameDateTime } from "../../../src/core/game-clock";
import type { TeamPage } from "../../../src/team/page";
import { DEFAULT_TIMEZONE } from "../../../src/zones";
import type { MessagesData } from "../../team/messages";
import { useWorkspace } from "../../workspace";
import { weekday } from "../calendar/dates";
import { type WeekGame, weekGamesQuery } from "./week";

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
