import type { Previews } from "../catalog";
import PenaltyBox from "../examples/PenaltyBox";
import RinkTicker from "../examples/RinkTicker";
import SeasonSaves from "../examples/SeasonSaves";
import SeriesLeaders from "../examples/SeriesLeaders";
import type { examples } from "./transitions";

export const previews = {
  "SeasonSaves.tsx": SeasonSaves,
  "PenaltyBox.tsx": PenaltyBox,
  "RinkTicker.tsx": RinkTicker,
  "SeriesLeaders.tsx": SeriesLeaders,
} satisfies Previews<typeof examples>;
