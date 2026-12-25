/** A practice moved or cancelled. */

import { type Bench, stored } from "./bench";
import { answers, CHANNELS, changeGame, club, crests, game } from "./club";
import type { Scene } from "./scene";

const up = club(
  "2026-12-22T09:00",
  game({
    id: "practice",
    at: "2026-12-29T20:15",
    opponent: "",
    rink: "Rink 1",
    kind: "practice",
  }),
  game({
    id: "ducks",
    at: "2027-01-02T19:45",
    opponent: "Puddle Ducks",
    rink: "Rink 1",
  }),
  crests,
  async (bench) => {
    await bench.alarm();
    bench.at("2026-12-22T18:10");
    await bench.alarm();
  },
  answers({ Moreau: "in", Hollander: "in", Germaine: "in" }, "practice"),
);

const change = async (
  bench: Bench,
  at: string,
  what: Parameters<typeof changeGame>[1],
) => {
  bench.at(at);
  await changeGame("practice", what)(bench);
  await bench.alarm();
  await bench.alarm();
};
const direct = (bench: Bench) =>
  bench.out.findLast((out) => out.reader === "Moreau");

const scenes: Scene[] = [
  {
    page: "02",
    title: "Practice: Moved",
    ...stored(up, async (bench) => {
      await change(bench, "2026-12-28T17:20", { at: "2026-12-29T20:45" });
      return direct(bench);
    }),
  },
  {
    page: "02",
    title: "Practice: Cancelled",
    ...stored(up, async (bench) => {
      await change(bench, "2026-12-29T15:00", { status: "cancelled" });
      return direct(bench);
    }),
  },
  {
    page: "02",
    title: "The card, cancelled",
    ...stored(up, async (bench) => {
      await change(bench, "2026-12-29T09:00", { status: "cancelled" });
      return bench.out.findLast((out) => out.channel === CHANNELS["ice-owls"]);
    }),
  },
];

export default scenes;
