import type { SweaterColors } from "../../../../packages/ui/src/ice";
import type { Scrimmage } from "../../../../src/team/coaching/scrimmage-types";

/** The cloth of every sweater color that film can tell apart, in the order of `shirtColors`. */
const cloths = [
  "",
  "#f3f7f8",
  "#15191c",
  "#8a949b",
  "#c2212f",
  "#e0661b",
  "#f0c419",
  "#1c7a3e",
  "#0f8b8d",
  "#1c52ad",
  "#12294d",
  "#5b3a91",
  "#e88bb0",
  "#6e1a2b",
  "#7fd0ee",
  "#c0912f",
  "#a3cf2f",
];
/** Without a color the sweater stays plain. */
export function clothOf(color?: number): SweaterColors | undefined {
  const primary = color ? cloths[color] : undefined;
  if (!primary) return;
  const light = [1, 6, 12, 14, 15, 16].includes(color ?? 0);
  return { primary, secondary: light ? "#15191c" : "#f3f7f8" };
}

/** One sweater, one color: the reader's own, or the linked sweater of that jersey. */
export function clothFor(session: Scrimmage, number: number) {
  return clothOf(
    number === session.myNumber
      ? session.myColor
      : session.links?.find((item) => item.number === number)?.sweater?.color,
  );
}
