/** A press on the ticket as it stood before the game moved. */

import { stored } from "./bench";
import { answers, changeGame, club, crests, game } from "./club";
import type { Scene } from "./scene";

const scenes: Scene[] = [
  {
    page: "06",
    title: "The time moved under his thumb",
    ...stored(
      club(
        "2026-12-10T09:00",
        game({ rink: "Iceplex, Rink 2" }),
        crests,
        async (bench) => {
          await bench.alarm();
          bench.at("2026-12-10T18:10");
          await bench.alarm();
        },
        answers({ Moreau: "in" }),
      ),
      async (bench) => {
        const card = bench.out.at(-1);
        bench.at("2026-12-16T12:09");
        await changeGame("northshore", { at: "2026-12-17T22:15" })(bench);
        await bench.alarm();
        bench.at("2026-12-16T12:10");
        // The ticket on his screen is still the one from last week.
        await bench.pressOn(card, "tm:game:northshore:in", "Moreau");
        return bench.out.slice(-1);
      },
    ),
  },
];

export default scenes;
