import { stored } from "./bench";
import { closed, club, game } from "./club";
import { noTeam } from "./no-team";
import type { Scene } from "./scene";

export default [
  {
    page: "02",
    title: "In the server, on no team",
    ...stored(club("2026-12-16T12:14", game(), noTeam), async (bench) => {
      await bench.command("next", [], "Reed");
    }),
  },
  {
    page: "02",
    title: "Messages do not arrive",
    ...stored(club("2026-12-10T18:23", game()), async (bench) => {
      await closed("Moreau")(bench);
      await bench.command("next", [], "Moreau");
      return bench.out.findLast((out) => out.private);
    }),
  },
] satisfies Scene[];
