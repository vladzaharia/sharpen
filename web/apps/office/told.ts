import { counted } from "../../../src/copy";
import type { toldBy } from "../../../src/team/games";

export type Told = ReturnType<typeof toldBy>;

/** Who hears of a save. `messages`: the change is a move or a cancellation. */
export function tellsLine(told: Told, messages: boolean) {
  const players = messages ? told.players : 0;
  if (!players)
    return told.channel ? "Updates Who's in, no messages" : "Nobody is told";
  return `Tells ${counted(players, "player")} who ${players === 1 ? "is" : "are"} in or maybe${told.channel ? " and updates Who's in" : ""}`;
}
