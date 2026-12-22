import { HONE_PLUS, TRAINING } from "../copy";

/** What a team has: Hone+, lineups drafted by Hone, or neither. */
export type Level = "plus" | "basic" | "off";

/** `team.hone` as the server sends it. */
export const levelOf = (hone: "plus" | "training" | undefined): Level =>
  hone === "plus" ? "plus" : hone === "training" ? "off" : "basic";

export const trainingName = (level: Level) =>
  level === "plus" ? HONE_PLUS : TRAINING;
