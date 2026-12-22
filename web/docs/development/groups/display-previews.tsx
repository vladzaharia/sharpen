import type { Previews } from "../catalog";
import Carpool from "../examples/Carpool";
import CopyRoster from "../examples/CopyRoster";
import LockerCards from "../examples/LockerCards";
import NightPlan from "../examples/NightPlan";
import PairQueue from "../examples/PairQueue";
import SharpenQueue from "../examples/SharpenQueue";
import TeamColor from "../examples/TeamColor";
import type { examples } from "./display";

export const previews = {
  "TeamColor.tsx": TeamColor,
  "Carpool.tsx": Carpool,
  "LockerCards.tsx": LockerCards,
  "SharpenQueue.tsx": SharpenQueue,
  "CopyRoster.tsx": CopyRoster,
  "NightPlan.tsx": NightPlan,
  "PairQueue.tsx": PairQueue,
} satisfies Previews<typeof examples>;
