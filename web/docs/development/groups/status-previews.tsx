import type { Previews } from "../catalog";
import DropInIce from "../examples/DropInIce";
import FixList from "../examples/FixList";
import LeaveBefore from "../examples/LeaveBefore";
import ShotChallenge from "../examples/ShotChallenge";
import type { examples } from "./status";

export const previews = {
  "ShotChallenge.tsx": ShotChallenge,
  "DropInIce.tsx": DropInIce,
  "LeaveBefore.tsx": LeaveBefore,
  "FixList.tsx": FixList,
} satisfies Previews<typeof examples>;
