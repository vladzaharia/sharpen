import type { LineupResult } from "../lineup";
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

/** Stage 2 of automatic lineups; see engine.ts. Spares, positions and the dressed set are stage 1's, untouched. */
export function buildSmartLineup(input: SmartInput): LineupResult {
  return buildSmartDetailed(input).result;
}
