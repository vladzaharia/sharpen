import type { Example } from "../catalog";

export const examples = [
  {
    id: "bag-label",
    title: "Bag label",
    file: "BagLabel.tsx",
    usage:
      "Choose a jersey. Scan the label or copy its printed code. BagLabel.tsx uses uqr 0.1.3.",
    api: {
      QRCode:
        "Supply a label and a square matrix of booleans from a trusted encoder with no border. True marks a dark module. The renderer adds a four-module quiet zone. Set size in pixels.",
    },
  },
] as const satisfies readonly Example[];
