import { stored } from "./bench";
import { club, game } from "./club";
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
] satisfies Scene[];
