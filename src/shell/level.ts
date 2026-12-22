import { HONE_PLUS, TRAINING } from "../copy";

/** What a team has: Hone+, lineups drafted by Hone, or neither. */
export type Level = "plus" | "basic" | "off";

/** The level of a team as the server sends it. Undefined until the team is loaded, so that nobody
 * sees the other version for a moment. */
export const levelOf = (
  team: { hone?: "plus" | "training" } | undefined,
): Level | undefined =>
  team &&
  (team.hone === "plus" ? "plus" : team.hone === "training" ? "off" : "basic");

export const trainingName = (level: Level) =>
  level === "plus" ? HONE_PLUS : TRAINING;
