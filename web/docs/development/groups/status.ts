import type { Example } from "../catalog";

export const examples = [
  {
    id: "shot-challenge",
    title: "Shot challenge",
    file: "ShotChallenge.tsx",
    usage:
      "Log three shots per round. Announce a change once, even when it updates several totals.",
    api: {
      Progress:
        "Supply a label and optional id. Use a positive max (100 by default) and a value from zero to max. Omit value for an indeterminate line or spinning ring. Set shape to ring for a circle and valueText for visible and spoken units.",
    },
  },
  {
    id: "drop-in-ice",
    title: "Drop-in ice",
    file: "DropInIce.tsx",
    usage:
      "Choose a time with the arrow keys. The skater count and goalie availability follow the selected session.",
    api: {
      Meter:
        "Measure a quantity with label, value, min and max. The default range is 0 to 100. Set id, tone and valueText as needed. Use Progress for work in motion.",
    },
  },
] as const satisfies readonly Example[];
