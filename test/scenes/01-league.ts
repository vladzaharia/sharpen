/** The league has another time, and the Captain says which one holds. */

import { type Bench, type Out, stored } from "./bench";
import { club, crests, game, positions } from "./club";
import { moved, saying } from "./league-moves";
import type { Scene } from "./scene";

const listed = async (bench: Bench) => {
  await club("2026-12-10T09:00", game(), crests, positions)(bench);
  await bench.alarm();
};

export default [
  {
    page: "01",
    title: "The league says another time",
    ...stored(listed, async (bench) => {
      bench.at("2026-12-14T09:00");
      await moved([{ game: "northshore", time: "2026-12-17T22:00" }])(bench);
      await bench.alarm();
      return saying(bench, "Which one?") as Out;
    }),
  },
] satisfies Scene[];
