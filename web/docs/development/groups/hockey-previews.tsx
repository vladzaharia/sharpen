import type { Previews } from "../catalog";
import GameReply from "../examples/GameReply";
import RollCall from "../examples/RollCall";
import type { examples } from "./hockey";

export const previews = {
  "GameReply.tsx": GameReply,
  "RollCall.tsx": RollCall,
} satisfies Previews<typeof examples>;
