import type { Previews } from "../catalog";
import Faceoff from "../examples/Faceoff";
import LineChange from "../examples/LineChange";
import Lineup from "../examples/Lineup";
import type { examples } from "./ice";

export const previews = {
  "Lineup.tsx": Lineup,
  "LineChange.tsx": LineChange,
  "Faceoff.tsx": Faceoff,
} satisfies Previews<typeof examples>;
