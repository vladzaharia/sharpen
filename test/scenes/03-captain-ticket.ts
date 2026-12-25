/** The game's ticket in the Captains channel. */

import { type Bench, type Out, stored } from "./bench";
import { answers, CHANNELS, club, game, positions } from "./club";
import type { Scene } from "./scene";

const seed = async (bench: Bench) => {
  await club(
    "2026-12-14T08:00",
    game({ at: "2026-12-16T21:00", opponent: "Fog Hawks" }),
    positions,
  )(bench);
  await bench.inServer(({ storage }) => {
    storage.kv.put("settings", {
      ...storage.kv.get<object>("settings"),
      team: { captainsChannelId: CHANNELS.captains },
    });
  });
  await bench.alarm();
};

const ticket = (bench: Bench) =>
  bench.out
    .filter((out: Out) =>
      /things? open|nothing open/.test(JSON.stringify(out.message)),
    )
    .slice(-1);

export default [
  {
    page: "03",
    title: "The game in #captains",
    ...stored(seed, async (bench) => {
      bench.at("2026-12-14T09:00");
      await bench.alarm(2);
      await answers({ Moreau: "in", Germaine: "in", Dolo: "in" })(bench);
      bench.at("2026-12-14T18:30");
      await bench.alarm(2);
      return ticket(bench);
    }),
  },
] satisfies Scene[];
