import type { Previews } from "../catalog";
import BenchReaction from "../examples/BenchReaction";
import CompareRoster from "../examples/CompareRoster";
import GamePayload from "../examples/GamePayload";
import LineupMessage from "../examples/LineupMessage";
import RosterChecks from "../examples/RosterChecks";
import type { examples } from "./editor";

export const previews = {
  "LineupMessage.tsx": LineupMessage,
  "BenchReaction.tsx": BenchReaction,
  "CompareRoster.tsx": CompareRoster,
  "GamePayload.tsx": GamePayload,
  "RosterChecks.tsx": RosterChecks,
} satisfies Previews<typeof examples>;
