import type { Previews } from "../catalog";
import BenchCommands from "../examples/BenchCommands";
import BoardTools from "../examples/BoardTools";
import DrillQueue from "../examples/DrillQueue";
import GearCount from "../examples/GearCount";
import LineExport from "../examples/LineExport";
import PracticePlan from "../examples/PracticePlan";
import RinkDirectory from "../examples/RinkDirectory";
import type { examples } from "./actions";

export const previews = {
  "PracticePlan.tsx": PracticePlan,
  "BoardTools.tsx": BoardTools,
  "GearCount.tsx": GearCount,
  "DrillQueue.tsx": DrillQueue,
  "RinkDirectory.tsx": RinkDirectory,
  "LineExport.tsx": LineExport,
  "BenchCommands.tsx": BenchCommands,
} satisfies Previews<typeof examples>;
