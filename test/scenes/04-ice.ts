import { stored } from "./bench";
import { club, type IceTime, iceTimes, sharpening, skates } from "./club";
import type { Scene } from "./scene";

const week: IceTime[] = [
  { at: "2026-12-14T06:00", left: 18 },
  { at: "2026-12-15T12:00", left: 15 },
  { at: "2026-12-16T20:45", left: 11 },
  { at: "2026-12-17T06:00", left: 9 },
  { at: "2026-12-17T20:45", left: 6 },
  { at: "2026-12-18T12:00", left: 14 },
  { at: "2026-12-19T07:15", left: 12 },
  { at: "2026-12-19T12:30", left: 20 },
  { at: "2026-12-20T09:00", left: 16 },
  { at: "2026-12-20T18:15", left: 16 },
];

const scenes: Scene[] = [
  {
    page: "04",
    title: "Reserve a slot",
    ...stored(
      club("2026-12-15T18:00", sharpening(), skates("Bo")),
      async (bench) => {
        bench.at("2026-12-17T10:06");
        await bench.press("sharpen:reserve");
      },
    ),
  },
  {
    page: "04",
    title: "Sunday 6:00 PM, new",
    ...stored(club("2026-12-13T18:00", iceTimes(week)), async () => {}),
  },
];
export default scenes;
