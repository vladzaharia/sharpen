import type { SweaterColors } from "../../../../packages/ui/src/ice";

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
];
/** Without a color the sweater stays plain. */
export function clothOf(color?: number): SweaterColors | undefined {
  const primary = color ? cloths[color] : undefined;
  if (!primary) return;
  const light = color === 1 || color === 6 || color === 12;
  return { primary, secondary: light ? "#15191c" : "#f3f7f8" };
}
