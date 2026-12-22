import type { Previews } from "../catalog";
import FinalScore from "../examples/FinalScore";
import GameActions from "../examples/GameActions";
import LineExport from "../examples/LineExport";
import RinkDirectory from "../examples/RinkDirectory";
import type { examples } from "./actions";

export const previews = {
  "GameActions.tsx": GameActions,
  "FinalScore.tsx": FinalScore,
  "RinkDirectory.tsx": RinkDirectory,
  "LineExport.tsx": LineExport,
} satisfies Previews<typeof examples>;
