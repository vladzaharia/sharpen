import type { Previews } from "../catalog";
import DropInIce from "../examples/DropInIce";
import FixList from "../examples/FixList";
import ShotChallenge from "../examples/ShotChallenge";
import type { examples } from "./status";

export const previews = {
  "ShotChallenge.tsx": ShotChallenge,
  "DropInIce.tsx": DropInIce,
  "FixList.tsx": FixList,
} satisfies Previews<typeof examples>;
