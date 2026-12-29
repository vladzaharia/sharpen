import { gamesQuery } from "../player/api";

/** The team's played games, whose crests and results its dates wear. */
export const resultsQuery = (guild: string, team: string, staff: boolean) =>
  gamesQuery(guild, {
    team,
    segment: "results",
    ...(staff && { surface: "gameday" as const }),
  });
