import type { Previews } from "../catalog";
import GameReply from "../examples/GameReply";
import GameSummary from "../examples/GameSummary";
import Lineup from "../examples/Lineup";
import RollCall from "../examples/RollCall";
import SkateBooking from "../examples/SkateBooking";
import type { examples } from "./hockey";

export const previews = {
  "GameReply.tsx": GameReply,
  "RollCall.tsx": RollCall,
  "GameSummary.tsx": GameSummary,
  "Lineup.tsx": Lineup,
  "SkateBooking.tsx": SkateBooking,
} satisfies Previews<typeof examples>;
