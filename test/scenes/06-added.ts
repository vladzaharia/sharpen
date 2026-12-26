import { guildId, workshop } from "../helpers";
import { stored } from "./bench";
import { PEOPLE } from "./club";
import type { Scene } from "./scene";

export default [
  {
    page: "06",
    title: "No club by that name",
    ...stored(
      // A server with nothing stored: Sharpen has only just been added.
      async (bench) => bench.at("2026-12-15T17:59"),
      async (bench) => {
        await workshop().sharpenAdded(
          guildId,
          PEOPLE.Moreau.id,
          "Ice Owls",
          "https://sharpen.here",
        );
        await bench.alarm(1);
      },
    ),
  },
] satisfies Scene[];
