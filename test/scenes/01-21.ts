import { stored } from "./bench";
import { CHANNELS, club, game } from "./club";
import type { Scene } from "./scene";

export default [
  {
    page: "01",
    title: "The very first ticket of a team",
    ...stored(club("2026-12-10T09:00", game()), async (bench) => {
      await bench.alarm();
      return bench.out.findLast(
        (out) => out.channel === CHANNELS["ice-owls"],
      ) as (typeof bench.out)[number];
    }),
  },
] satisfies Scene[];
