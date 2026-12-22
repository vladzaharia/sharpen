import type { Previews } from "../catalog";
import SeasonGames from "../examples/SeasonGames";
import type { examples } from "./navigation";

export const previews = {
  "SeasonGames.tsx": SeasonGames,
} satisfies Previews<typeof examples>;
