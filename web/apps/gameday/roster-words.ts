import {
  POSITION_GROUP_NAMES,
  POSITION_NAMES,
  RANK_NAMES,
} from "../../../src/copy";
import type {
  GamedayPlayer,
  GamedayPlayers,
} from "../../../src/team/gameday-home";

export const firstName = (name: string) => name.split(" ")[0] ?? name;

export const rankWord = (player: Pick<GamedayPlayer, "rank">) =>
  player.rank && player.rank !== "player" ? RANK_NAMES[player.rank] : null;

export const positionWords = (player: Pick<GamedayPlayer, "positions">) =>
  player.positions.map((position) => POSITION_NAMES[position]).join(", ");

/** The one thing that keeps a player from a game or from a message. */
export const markOf = (
  player: Pick<GamedayPlayer, "suspended" | "hasContact">,
) => (player.suspended ? "suspended" : player.hasContact ? null : "contact");

/** "Centers 2, Wings 5": who has not answered is counted by the total alone. */
export const countsLine = (groups: GamedayPlayers["groups"]) =>
  groups
    .filter((group) => group.position && group.players.length)
    .map(
      (group) =>
        `${POSITION_GROUP_NAMES[group.position as keyof typeof POSITION_GROUP_NAMES]} ${group.players.length}`,
    )
    .join(", ");

/** One rack after another, each as wide as the rail. */
export const racksOf = <T>(all: readonly T[], many: number) =>
  Array.from({ length: Math.ceil(all.length / many) }, (_, at) =>
    all.slice(at * many, (at + 1) * many),
  );
