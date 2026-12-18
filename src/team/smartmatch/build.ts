import { buildLineup, type LineupResult } from "../lineup";
import { buildSmartDetailed, type SmartInput } from "./engine";

export {
  type Band,
  type Level,
  type LineupMethod,
  MAX_ARRANGEMENTS,
  SMARTMATCH_GENERATOR,
  type SmartInput,
  TRADITIONAL_GENERATOR,
} from "./engine";

// The roster reads team scores before the builder supplies the draft date and line format.
export type DraftInput = Omit<SmartInput, "pairs"> & {
  pairs:
    | SmartInput["pairs"]
    | ((
        gameId: string,
        positional: boolean,
        method: SmartInput["method"],
      ) => SmartInput["pairs"] | null);
};
export function draftPairs(input: DraftInput, positional: boolean) {
  if (typeof input.pairs !== "function") return input.pairs;
  return input.pairs(input.gameId, positional, input.method);
}

/** Stage 2 of automatic lineups; see engine.ts. Spares, positions and the dressed set are stage 1's, untouched. */
export function buildSmartLineup(input: DraftInput): LineupResult {
  const pairs = draftPairs(input, true);
  // A film-only team may have no qualifying evidence for this particular draft.
  if (pairs === null) return buildLineup(input);
  return buildSmartDetailed({ ...input, pairs }).result;
}
