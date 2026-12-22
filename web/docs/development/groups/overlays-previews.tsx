import type { Previews } from "../catalog";
import GameTour from "../examples/GameTour";
import LineupActions from "../examples/LineupActions";
import PeriodTools from "../examples/PeriodTools";
import RinkDoors from "../examples/RinkDoors";
import TeamNote from "../examples/TeamNote";
import type { examples } from "./overlays";

export const previews = {
  "TeamNote.tsx": TeamNote,
  "LineupActions.tsx": LineupActions,
  "GameTour.tsx": GameTour,
  "RinkDoors.tsx": RinkDoors,
  "PeriodTools.tsx": PeriodTools,
} satisfies Previews<typeof examples>;
