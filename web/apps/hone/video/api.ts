import type { VideoOptions } from "../../../../src/team/coaching/video-api";
import { ApiError, get, workspaceKey } from "../../../client";
import type { HubData } from "../data";
import { FilmError } from "./model";

export const path = "/api/gameday/hone/video";
export const videoKey = (guild: string, team: string) =>
  [...workspaceKey(guild), "gameday", "hone", team, "video"] as const;
export function failure(error: unknown, message: string) {
  return error instanceof FilmError || error instanceof ApiError
    ? error
    : new Error(message);
}

export async function readOptions(
  guild: string,
  team: string,
  signal: AbortSignal,
) {
  const options = await get<VideoOptions>(path, {
    guild,
    values: { team },
    signal,
  });
  if (options.budget.teamId !== team)
    throw new FilmError("fixture", "Game film is unavailable.");
  return options;
}

export type Desk = {
  guild: string;
  data: HubData;
  options: VideoOptions;
  refresh: () => void;
  busy: boolean;
  lock: (busy: boolean) => void;
};
