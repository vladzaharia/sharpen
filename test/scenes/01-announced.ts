import { stored } from "./bench";
import { club, game } from "./club";
import type { Scene } from "./scene";

const scenes: Scene[] = [
  {
    page: "01",
    title: "The card arrives",
    ...stored(club("2026-12-10T21:30", game()), (bench) => bench.alarm()),
  },
];
export default scenes;
