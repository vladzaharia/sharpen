import type { Previews } from "../catalog";
import Carpool from "../examples/Carpool";
import CopyRoster from "../examples/CopyRoster";
import LockerCards from "../examples/LockerCards";
import SharpenQueue from "../examples/SharpenQueue";
import TeamColor from "../examples/TeamColor";
import type { examples } from "./display";

export const previews = {
  "TeamColor.tsx": TeamColor,
  "Carpool.tsx": Carpool,
  "LockerCards.tsx": LockerCards,
  "SharpenQueue.tsx": SharpenQueue,
  "CopyRoster.tsx": CopyRoster,
} satisfies Previews<typeof examples>;
