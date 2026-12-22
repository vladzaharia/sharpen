import type { Previews } from "../catalog";
import FinalScore from "../examples/FinalScore";
import GameActions from "../examples/GameActions";
import JerseyNumber from "../examples/JerseyNumber";
import LineExport from "../examples/LineExport";
import RinkDirectory from "../examples/RinkDirectory";
import type { examples } from "./actions";

export const previews = {
  "GameActions.tsx": GameActions,
  "FinalScore.tsx": FinalScore,
  "JerseyNumber.tsx": JerseyNumber,
  "RinkDirectory.tsx": RinkDirectory,
  "LineExport.tsx": LineExport,
} satisfies Previews<typeof examples>;
