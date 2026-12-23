import { stored } from "./bench";
import { club, iceTimes } from "./club";
import type { Scene } from "./scene";

const scenes: Scene[] = [
  {
    page: "06",
    title: "I'm going, without a team",
    ...stored(
      club(
        "2026-12-13T18:00",
        iceTimes([{ at: "2026-12-16T12:15", left: 12 }]),
      ),
      async (bench) => {
        bench.at("2026-12-15T12:22");
        await bench.alarm();
        await bench.press("sp:go", "Robin");
      },
    ),
  },
];
export default scenes;
