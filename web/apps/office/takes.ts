/* How much a delete takes with it, from what the page has already read. */
import { counted } from "../../../src/copy";

/** `games` and `players` are left out when they were not read: nothing is guessed. */
export function teamDeleteWords(
  teamId: string,
  games: number | undefined,
  players: readonly { teams: readonly string[] }[] | undefined,
) {
  const left = players?.filter(
    (player) => player.teams.length === 1 && player.teams[0] === teamId,
  ).length;
  return [
    games === undefined
      ? "This deletes the team’s games."
      : games &&
        `This deletes ${counted(games, "game")}, with ${games === 1 ? "its" : "their"} results and attendance.`,
    left && `${counted(left, "player is", "players are")} left without a team.`,
  ]
    .filter(Boolean)
    .join(" ");
}
