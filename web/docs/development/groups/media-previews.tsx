import type { Previews } from "../catalog";
import BagLabel from "../examples/BagLabel";
import type { examples } from "./media";

export const previews = {
  "BagLabel.tsx": BagLabel,
} satisfies Previews<typeof examples>;
