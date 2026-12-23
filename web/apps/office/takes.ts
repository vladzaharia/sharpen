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

type Booked = {
  id: string;
  startsAt: number;
  seriesId?: string | null;
  reservations: readonly { completed_at?: number | null }[];
};

/** The bookings not yet sharpened that cancelling removes, for one session or the rest of its series. */
export function bookingsLost(
  sessions: readonly Booked[],
  session: Booked,
  following: boolean,
) {
  const cancelled =
    following && session.seriesId
      ? sessions.filter(
          (other) =>
            other.seriesId === session.seriesId &&
            other.startsAt >= session.startsAt,
        )
      : [session];
  return cancelled
    .flatMap((one) => one.reservations)
    .filter((booking) => !booking.completed_at).length;
}
