/** The league moves several games at once: one message. */

import { type Bench, type Out, stored } from "./bench";
import { club, crests, game, positions } from "./club";
import { moved, saying } from "./league-moves";
import type { Scene } from "./scene";

export const threeGames = async (bench: Bench) => {
  await club(
    "2026-12-19T08:00",
    game({ id: "ducks", at: "2027-01-02T19:45", opponent: "Puddle Ducks" }),
    game({ id: "barn", at: "2027-01-07T21:30", opponent: "Barn Owls" }),
    game({ id: "wolves", at: "2027-01-13T20:45", opponent: "Wolves" }),
    crests,
    positions,
  )(bench);
  await bench.alarm();
};
export const threeMoved = moved([
  { game: "ducks", time: "2027-01-02T19:00" },
  { game: "barn", rink: "Rink 4" },
  { game: "wolves", time: "2027-01-13T20:00" },
]);

export default [
  {
    page: "03",
    title: "Three games at once",
    ...stored(threeGames, async (bench) => {
      bench.at("2026-12-19T09:00");
      await threeMoved(bench);
      await bench.alarm();
      return saying(bench, "Take the new times?") as Out;
    }),
  },
] satisfies Scene[];
