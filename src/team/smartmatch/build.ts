import { buildLineup, type LineupResult } from "../lineup";
import { buildSmartDetailed, type SmartInput } from "./engine";
import type { DraftProjection } from "./projection";
import { improveDraft } from "./ranking";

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
export type DraftHistory = {
  pairs: SmartInput["pairs"] | null;
  /** Core pairs before the separate Hone+ overlap bonus. The second pass
   * never awards the same film again as ordinary team experience. */
  historicalPairs?: SmartInput["pairs"];
  projection: DraftProjection | null;
};
export type DraftLookup = (
  gameId: string,
  positional: boolean,
  method: SmartInput["method"],
) => DraftHistory;
export type DraftInput = Omit<SmartInput, "pairs"> & {
  pairs: SmartInput["pairs"] | DraftLookup;
};
export function draftHistory(
  input: DraftInput,
  positional: boolean,
): DraftHistory {
  if (typeof input.pairs !== "function")
    return { pairs: input.pairs, projection: null };
  const history = input.pairs(input.gameId, positional, input.method);
  const eligible = new Set(input.players.map((p) => p.personId));
  if (
    input.method !== "smartmatch" ||
    history.projection?.gameId !== input.gameId ||
    history.projection.positional !== positional ||
    // A manual lock can retain a suspended player outside the automatic pool.
    input.locked.some(
      (slot) => slot.personId !== null && !eligible.has(slot.personId),
    )
  )
    return { pairs: history.pairs, projection: null };
  return history;
}
export function draftPairs(input: DraftInput, positional: boolean) {
  return draftHistory(input, positional).pairs;
}

/** Stage 2 of automatic lineups; see engine.ts. Spares, positions and the dressed set are stage 1's, untouched. */
export function buildSmartLineup(input: DraftInput): LineupResult {
  const { pairs, projection, historicalPairs } = draftHistory(input, true);
  // Without a stored model or qualifying overlaps, keep the plain assignment.
  const result =
    pairs === null
      ? buildLineup(input)
      : buildSmartDetailed({ ...input, pairs }).result;
  if (projection)
    improveDraft(result.slots, projection, input.levels, historicalPairs ?? {});
  return result;
}
