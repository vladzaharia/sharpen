import type { Previews } from "../catalog";
import DropInIce from "../examples/DropInIce";
import ShotChallenge from "../examples/ShotChallenge";
import type { examples } from "./status";

export const previews = {
  "ShotChallenge.tsx": ShotChallenge,
  "DropInIce.tsx": DropInIce,
} satisfies Previews<typeof examples>;
