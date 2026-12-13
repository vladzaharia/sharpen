import type { Previews } from "../catalog";
import BenchPicks from "../examples/BenchPicks";
import DivisionTotals from "../examples/DivisionTotals";
import GameSchedule from "../examples/GameSchedule";
import PlaybookFiles from "../examples/PlaybookFiles";
import PracticeNotes from "../examples/PracticeNotes";
import PrepBoard from "../examples/PrepBoard";
import SharpenQueue from "../examples/SharpenQueue";
import StaffChart from "../examples/StaffChart";
import type { examples } from "./structure";
export const previews = {
  "PlaybookFiles.tsx": PlaybookFiles,
  "DivisionTotals.tsx": DivisionTotals,
  "BenchPicks.tsx": BenchPicks,
  "SharpenQueue.tsx": SharpenQueue,
  "PrepBoard.tsx": PrepBoard,
  "GameSchedule.tsx": GameSchedule,
  "StaffChart.tsx": StaffChart,
  "PracticeNotes.tsx": PracticeNotes,
} satisfies Previews<typeof examples>;
