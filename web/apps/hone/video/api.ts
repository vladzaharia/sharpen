import type { VideoOptions } from "../../../../src/team/coaching/video-api";
import { ApiError, get, workspaceKey } from "../../../client";
import type { HubData } from "../data";
import { FilmError } from "./model";
import { validMeters } from "./review";

export const path = "/api/gameday/hone/video";
export const videoKey = (guild: string, team: string) =>
  [...workspaceKey(guild), "gameday", "hone", team, "video"] as const;
export function failure(error: unknown, message: string) {
  return error instanceof FilmError ||
    (error instanceof ApiError && error.status < 500)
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
  if (
    options?.teamId !== team ||
    !/^\d{4}-(0[1-9]|1[012])$/.test(options.month) ||
    typeof options.enabled !== "boolean" ||
    typeof options.livebarn !== "boolean" ||
    typeof options.upload !== "boolean" ||
    !validMeters(options.used) ||
    (options.remaining !== null && !validMeters(options.remaining)) ||
    !Array.isArray(options.games) ||
    !Array.isArray(options.teams) ||
    !Array.isArray(options.jobs)
  )
    throw new FilmError("fixture", "Game film is unavailable.");
  return options;
}

export type Desk = {
  openReport?: (id: string) => void;
  guild: string;
  data: HubData;
  options: VideoOptions;
  refresh: () => void;
  busy: boolean;
  lock: (busy: boolean) => void;
};
