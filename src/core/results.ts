import { FORFEIT_MARK, OUTCOME_WORDS } from "../copy";

/** How a game ended for us: the word that every app, Discord and a league's change use.
 * The stored result (W, L, T, OTL or SOL) decides: a forfeit may stand against its
 * digits. The digits say it only where nothing is stored. */
export const outcomeWord = (
  ours: number,
  theirs: number,
  result?: string | null,
) => {
  const stored =
    result?.[0] ?? (ours > theirs ? "W" : ours < theirs ? "L" : "T");
  return stored === "W"
    ? OUTCOME_WORDS.won
    : stored === "T"
      ? OUTCOME_WORDS.tied
      : OUTCOME_WORDS.lost;
};

/** "OT" or "SO" after the digits; nothing for a game that ended in time. */
export const lateMark = (decidedIn?: string | null) =>
  decidedIn && decidedIn !== "REG" ? decidedIn : "";

/** "Won 4–2", "Lost 2–3 OT", "Won 1–0, forfeit": our goals first. */
export const resultWords = (
  ours: number,
  theirs: number,
  {
    status,
    result,
    decidedIn,
  }: {
    status?: string | null;
    result?: string | null;
    decidedIn?: string | null;
  } = {},
) => {
  const forfeit = status === "forfeit";
  const words = [
    outcomeWord(ours, theirs, result),
    `${ours}–${theirs}`,
    forfeit ? "" : lateMark(decidedIn),
  ]
    .filter(Boolean)
    .join(" ");
  return forfeit ? `${words}, ${FORFEIT_MARK}` : words;
};
