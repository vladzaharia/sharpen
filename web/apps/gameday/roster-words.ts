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

/** The one word under a sweater in the strip: the first name, or the whole one where two share it. */
export const stripName = (
  player: Pick<GamedayPlayer, "personId" | "name">,
  players: readonly Pick<GamedayPlayer, "personId" | "name">[],
) =>
  players.some(
    (mate) =>
      mate.personId !== player.personId &&
      firstName(mate.name) === firstName(player.name),
  )
    ? player.name
    : firstName(player.name);

export const rankWord = (player: Pick<GamedayPlayer, "rank">) =>
  player.rank && player.rank !== "player" ? RANK_NAMES[player.rank] : null;

export const positionWords = (player: Pick<GamedayPlayer, "positions">) =>
  player.positions.map((position) => POSITION_NAMES[position]).join(", ");

/** What keeps a player from a game or from a message: each is said. */
export const marksOf = (
  player: Pick<GamedayPlayer, "suspended" | "hasContact" | "known">,
) => [
  ...(player.suspended ? (["suspended"] as const) : []),
  ...(player.hasContact ? [] : (["contact"] as const)),
  ...(player.known.missing ? [player.known.missing] : []),
];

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
