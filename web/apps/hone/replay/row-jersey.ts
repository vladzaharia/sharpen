import {
  printColor,
  printNumber,
  type ViewerPrint,
  validColor,
} from "../../../../src/team/coaching/replay-print";

/** The jersey the film's charts know the row's player by. Two of one number and nothing to
 * tell them apart: none, so the reader says which. */
export function rowJersey(
  jerseys: Iterable<number>,
  who: { number: number | null; ours?: boolean },
  viewer?: ViewerPrint,
) {
  // My own color is my team's: the other bench wears another.
  const team = validColor(viewer?.color) ? viewer.color : undefined;
  const worn = [...jerseys].filter(
    (key) =>
      validColor(printColor(key)) &&
      printNumber(key) === who.number &&
      (team === undefined ||
        who.ours === undefined ||
        who.ours === (printColor(key) === team)),
  );
  return worn.length === 1 ? worn[0] : undefined;
}
