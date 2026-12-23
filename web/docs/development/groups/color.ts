import type { Example } from "../catalog";

export const examples = [
  {
    id: "trim-colors",
    title: "Swatches",
    file: "TrimColors.tsx",
    usage: "Choose a named swatch with the arrow keys and copy its hex value.",
    api: {
      ColorSwatch:
        "Set value to a CSS hex color or ColorValue. Give the sample a label or mark it aria-hidden when the same information appears beside it.",
      parseColor:
        "Convert a CSS hex color to a ColorValue. Accepts three, four, six or eight digits after #. Invalid strings throw a TypeError.",
      formatColor:
        "Return the six-digit hex color, including an extra alpha byte when translucent. Pass true as the second argument to always include that byte, or false for an opaque fill.",
    },
    types: {
      ColorValue:
        "Set hue in degrees from 0 to 360. Saturation, brightness and alpha run from 0 to 100. Keep the full value between edits to preserve precision and hue at zero saturation.",
    },
  },
] as const satisfies readonly Example[];
