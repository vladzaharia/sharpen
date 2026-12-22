import type { Previews } from "../catalog";
import FindSubs from "../examples/FindSubs";
import GameFilters from "../examples/GameFilters";
import SeasonGames from "../examples/SeasonGames";
import type { examples } from "./navigation";

export const previews = {
  "SeasonGames.tsx": SeasonGames,
  "FindSubs.tsx": FindSubs,
  "GameFilters.tsx": GameFilters,
} satisfies Previews<typeof examples>;
