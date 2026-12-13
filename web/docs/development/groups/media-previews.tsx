import type { Previews } from "../catalog";
import BagLabel from "../examples/BagLabel";
import BreakoutFrames from "../examples/BreakoutFrames";
import PassingLanes from "../examples/PassingLanes";
import PracticeReplay from "../examples/PracticeReplay";
import RallyPreview from "../examples/RallyPreview";
import type { examples } from "./media";

export const previews = {
  "BreakoutFrames.tsx": BreakoutFrames,
  "PassingLanes.tsx": PassingLanes,
  "PracticeReplay.tsx": PracticeReplay,
  "RallyPreview.tsx": RallyPreview,
  "BagLabel.tsx": BagLabel,
} satisfies Previews<typeof examples>;
