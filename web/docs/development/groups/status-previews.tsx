import type { Previews } from "../catalog";
import BenchUpdates from "../examples/BenchUpdates";
import DropInIce from "../examples/DropInIce";
import JerseyChoices from "../examples/JerseyChoices";
import ShotChallenge from "../examples/ShotChallenge";
import TeamBus from "../examples/TeamBus";
import type { examples } from "./status";

export const previews = {
  "ShotChallenge.tsx": ShotChallenge,
  "DropInIce.tsx": DropInIce,
  "TeamBus.tsx": TeamBus,
  "JerseyChoices.tsx": JerseyChoices,
  "BenchUpdates.tsx": BenchUpdates,
} satisfies Previews<typeof examples>;
