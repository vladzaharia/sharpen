import type { Previews } from "../catalog";
import BagCheck from "../examples/BagCheck";
import GameFormats from "../examples/GameFormats";
import StarterChoice from "../examples/StarterChoice";
import type { examples } from "./utilities";

export const previews = {
  "GameFormats.tsx": GameFormats,
  "BagCheck.tsx": BagCheck,
  "StarterChoice.tsx": StarterChoice,
} satisfies Previews<typeof examples>;
