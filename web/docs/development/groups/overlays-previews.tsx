import type { Previews } from "../catalog";
import ArchiveLine from "../examples/ArchiveLine";
import BenchMenu from "../examples/BenchMenu";
import PeriodTools from "../examples/PeriodTools";
import PracticeJournal from "../examples/PracticeJournal";
import ReserveRink from "../examples/ReserveRink";
import SquadSidebar from "../examples/SquadSidebar";
import type { examples } from "./overlays";
export const previews = {
  "BenchMenu.tsx": BenchMenu,
  "ReserveRink.tsx": ReserveRink,
  "ArchiveLine.tsx": ArchiveLine,
  "SquadSidebar.tsx": SquadSidebar,
  "PracticeJournal.tsx": PracticeJournal,
  "PeriodTools.tsx": PeriodTools,
} satisfies Previews<typeof examples>;
