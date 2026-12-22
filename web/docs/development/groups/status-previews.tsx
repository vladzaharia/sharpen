import type { Previews } from "../catalog";
import DropInIce from "../examples/DropInIce";
import LeaveBefore from "../examples/LeaveBefore";
import ShotChallenge from "../examples/ShotChallenge";
import type { examples } from "./status";

export const previews = {
  "ShotChallenge.tsx": ShotChallenge,
  "DropInIce.tsx": DropInIce,
  "LeaveBefore.tsx": LeaveBefore,
} satisfies Previews<typeof examples>;
