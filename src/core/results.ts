import { BY_FORFEIT, OUTCOME_WORDS } from "../copy";

/** How a game ended for us: the word that every app, Discord and a league's change use. */
export const outcomeWord = (ours: number, theirs: number) =>
  ours > theirs
    ? OUTCOME_WORDS.won
    : ours < theirs
      ? OUTCOME_WORDS.lost
      : OUTCOME_WORDS.tied;

/** "OT" or "SO" after the digits; nothing for a game that ended in time. */
export const lateMark = (decidedIn?: string | null) =>
  decidedIn && decidedIn !== "REG" ? decidedIn : "";

/** "Won 4–2", "Lost 2–3 OT", "Won 1–0 by forfeit": our goals first. */
export const resultWords = (
  ours: number,
  theirs: number,
  { decidedIn, forfeit }: { decidedIn?: string | null; forfeit?: boolean } = {},
) =>
  [
    outcomeWord(ours, theirs),
    `${ours}–${theirs}`,
    forfeit ? BY_FORFEIT : lateMark(decidedIn),
  ]
    .filter(Boolean)
    .join(" ");
