import type { QueryClient } from "@tanstack/react-query";
import type {
  PlayerGameRow,
  PlayerGames,
  PlayerHome,
  PlayerSchedule,
} from "../../../src/player/views";
import type { Entry } from "../../../src/shell/directory";
import { workspaceKey } from "../../client";
import { signFor } from "../../shell/meanings";

type Read = Partial<
  Pick<PlayerGames, "games" | "leaders"> &
    Pick<PlayerHome, "stream" | "lastGame"> &
    Pick<PlayerSchedule, "items">
>;

/** Teammates and games in what Stride has already read. Nothing is asked of the server. */
export function alreadyRead(client: QueryClient, guild: string) {
  const games = new Map<string, PlayerGameRow>();
  const mates = new Map<string, { entry: Entry; team: string }>();
  const reads = client.getQueriesData<Read>({
    queryKey: [...workspaceKey(guild), "player"],
  });
  for (const [, data] of reads) {
    if (!data) continue;
    for (const row of data.games ?? []) games.set(row.id, row);
    for (const item of [...(data.stream ?? []), ...(data.items ?? [])])
      if ("game" in item) games.set(item.game.id, item.game);
    if (data.lastGame) games.set(data.lastGame.id, data.lastGame);
    const { leaders } = data;
    for (const row of [...(leaders?.points ?? []), ...(leaders?.goalies ?? [])])
      if (row.personId && !row.mine)
        mates.set(row.personId, {
          team: leaders?.teamId ?? "",
          entry: {
            id: `person ${row.personId}`,
            group: "team",
            sign: row.numeral ? `plate:${row.numeral}` : signFor("profile"),
            name: row.name,
            to: row.personId,
            words: "player teammate",
          },
        });
  }
  return { games: [...games.values()], mates: [...mates.values()] };
}
