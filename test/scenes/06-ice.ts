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
        await bench.press("sp:go", "Averman");
      },
    ),
  },
  {
    page: "06",
    title: "Every time full, the club on one",
    ...stored(
      club(
        "2026-12-13T18:00",
        iceTimes([
          { at: "2026-12-16T12:15", left: 0, going: ["Hollander", "Germaine"] },
          { at: "2026-12-18T12:15", left: 0 },
        ]),
      ),
      async (bench) => {
        bench.at("2026-12-15T12:22");
        await bench.alarm();
      },
    ),
  },
  {
    page: "06",
    title: "Another time on a full week",
    ...stored(
      club(
        "2026-12-13T18:00",
        iceTimes([
          { at: "2026-12-16T12:15", left: 0, going: ["Hollander"] },
          { at: "2026-12-18T12:15", left: 0 },
        ]),
      ),
      async (bench) => {
        bench.at("2026-12-15T12:22");
        await bench.alarm();
        await bench.press("sp:going", "Averman");
      },
    ),
  },
  {
    page: "06",
    title: "Only goalie places open",
    ...stored(
      club(
        "2026-12-13T18:00",
        iceTimes([
          { at: "2026-12-16T12:15", kind: "drop-in", left: 0, goalies: 1 },
        ]),
      ),
      async (bench) => {
        bench.at("2026-12-15T12:22");
        await bench.alarm();
      },
    ),
  },
];
export default scenes;
