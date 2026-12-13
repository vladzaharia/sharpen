import type { Previews } from "../catalog";
import DraftBoard from "../examples/DraftBoard";
import LineEditor from "../examples/LineEditor";
import OlderGames from "../examples/OlderGames";
import ScoringRace from "../examples/ScoringRace";
import TournamentList from "../examples/TournamentList";
import type { examples } from "./data";

export const previews = {
  "ScoringRace.tsx": ScoringRace,
  "TournamentList.tsx": TournamentList,
  "DraftBoard.tsx": DraftBoard,
  "LineEditor.tsx": LineEditor,
  "OlderGames.tsx": OlderGames,
} satisfies Previews<typeof examples>;
