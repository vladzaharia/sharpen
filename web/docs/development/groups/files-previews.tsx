import type { Previews } from "../catalog";
import BagInitials from "../examples/BagInitials";
import PracticeOrder from "../examples/PracticeOrder";
import RosterBatch from "../examples/RosterBatch";
import TeamPhoto from "../examples/TeamPhoto";
import type { examples } from "./files";

export const previews = {
  "TeamPhoto.tsx": TeamPhoto,
  "RosterBatch.tsx": RosterBatch,
  "PracticeOrder.tsx": PracticeOrder,
  "BagInitials.tsx": BagInitials,
} satisfies Previews<typeof examples>;
