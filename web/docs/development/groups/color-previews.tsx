import type { Previews } from "../catalog";
import ClubTheme from "../examples/ClubTheme";
import JerseyColor from "../examples/JerseyColor";
import OverlayTint from "../examples/OverlayTint";
import TrimColors from "../examples/TrimColors";
import type { examples } from "./color";

export const previews = {
  "JerseyColor.tsx": JerseyColor,
  "OverlayTint.tsx": OverlayTint,
  "TrimColors.tsx": TrimColors,
  "ClubTheme.tsx": ClubTheme,
} satisfies Previews<typeof examples>;
