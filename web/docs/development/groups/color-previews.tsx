import type { Previews } from "../catalog";
import TrimColors from "../examples/TrimColors";
import type { examples } from "./color";

export const previews = {
  "TrimColors.tsx": TrimColors,
} satisfies Previews<typeof examples>;
