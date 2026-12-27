import { NO_GOALIE } from "../../../../src/copy";
import { plural } from "../shared";

type Bench = {
  skaters: { in: number; max: number | null };
  goalies: { in: number };
};

/** Who is coming, in one sentence wherever it is read: "11 skaters, 1 goalie", or
 * "Full bench, 2 goalies" when no skater's seat is left. An empty net is said where
 * no other line on the screen says it. */
export function benchWords(counts: Bench | null | undefined, net = false) {
  if (!counts) return null;
  const { skaters, goalies } = counts;
  return [
    skaters.max && skaters.in >= skaters.max
      ? "Full bench"
      : plural(skaters.in, "skater"),
    goalies.in ? plural(goalies.in, "goalie") : net && NO_GOALIE.toLowerCase(),
  ]
    .filter(Boolean)
    .join(", ");
}

/** The same for someone who is asked to skate: how many are in, never that it is full. */
export const askedBench = (
  counts: Bench | null | undefined,
  seat: "skater" | "goalie",
) =>
  benchWords(
    counts && seat === "skater"
      ? { ...counts, skaters: { ...counts.skaters, max: null } }
      : counts,
  );

/** The open net, and who might still take it. */
export const goalieWords = (maybe?: string | null) =>
  `${NO_GOALIE} yet${maybe ? `, maybe ${maybe}` : ""}`;
