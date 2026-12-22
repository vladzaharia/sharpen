import type { LeagueSuggestion } from "./api";

/** What became of "Is this you?" for one league record. */
export type Said = "asked" | "contested" | "taken" | "linked" | "no";
export type Claimed = { row: LeagueSuggestion; said: Said; at: number };

/** The server knows a claim that still waits. How one ended is only said once. */
export const saidOf = (row: LeagueSuggestion): Said | undefined =>
  row.claimed ? (row.contested ? "contested" : "asked") : undefined;

/** The records the server offers, with those it took away since the person answered. What it
 * says about a claim wins over what was heard before. */
export function merged(
  rows: LeagueSuggestion[],
  kept: Record<string, Claimed>,
): { row: LeagueSuggestion; said?: Said }[] {
  const all: { row: LeagueSuggestion; said?: Said }[] = rows.map((row) => ({
    row,
    said: saidOf(row) ?? kept[row.target]?.said,
  }));
  const gone = Object.values(kept)
    .filter(
      ({ row, said }) =>
        // A claim that waited and is no longer listed was decided elsewhere.
        said !== "asked" &&
        said !== "contested" &&
        !rows.some(({ target }) => target === row.target),
    )
    .sort((a, b) => a.at - b.at);
  // Each stands where it stood, so no other row moves under a finger.
  for (const { row, said, at } of gone) all.splice(at, 0, { row, said });
  return all;
}
