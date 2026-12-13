import type { Example } from "../catalog";

export const examples = [
  {
    id: "jersey-fill",
    title: "Jersey color",
    file: "JerseyColor.tsx",
    usage:
      "Set a draft with the pointer, arrow keys or a typed value. Apply it to the jersey or reset to the last saved color.",
    api: {
      ColorPicker:
        "Pass label, value and onValueChange. Supply name to submit a full-length hex value. Enable alpha for a transparent color. Set disabled to lock the whole picker.",
      parseColor:
        "Convert a CSS hex color to a ColorValue. Accepts three, four, six or eight digits after #. Invalid strings throw a TypeError.",
      formatColor:
        "Return the six-digit hex color, including an extra alpha byte when translucent. Pass true as the second argument to always include that byte, or false for an opaque fill.",
    },
  },
  {
    id: "overlay-tint",
    title: "Wheel and opacity",
    file: "OverlayTint.tsx",
    usage:
      "Switch between the area and individual sliders without losing hue or opacity. Each axis also has a numeric field.",
    api: {
      ColorArea:
        "Set value and onValueChange. Tab between saturation and brightness. Drag in the plane, type a percentage or use the arrow keys.",
      ColorWheel:
        "Pass value and onValueChange for a hue measured clockwise from red at the top. The ring and number share one setting.",
      ColorSlider:
        "Choose a channel and pass value and onValueChange. Supply a custom label to distinguish multiple sliders for the same channel.",
      ColorInput:
        "Supply label, value and onValueChange for valid hex edits. Enable alpha for an optional opacity byte. An invalid draft stays editable and prevents form submission.",
    },
    types: {
      ColorValue:
        "Set hue in degrees from 0 to 360. Saturation, brightness and alpha run from 0 to 100. Keep the full value between edits to preserve precision and hue at zero saturation.",
      ColorChannel: "Choose hue, saturation, brightness or alpha.",
    },
  },
  {
    id: "trim-colors",
    title: "Swatches",
    file: "TrimColors.tsx",
    usage: "Choose a named swatch with the arrow keys and copy its hex value.",
    api: {
      ColorSwatch:
        "Set value to a CSS hex color or ColorValue. Give the sample a label or mark it aria-hidden when the same information appears beside it.",
      ColorSwatches:
        'Pass a label and options. Control the selected option through value and onValueChange, or start with defaultValue. Set name for a radio group in a form. Use layout="list" for a single column with dividers.',
    },
    types: {
      ColorOption:
        "Use a distinct value, visible label and hex color. Set disabled for an unavailable option.",
    },
  },
  {
    id: "club-theme",
    title: "Team theme",
    file: "ClubTheme.tsx",
    usage:
      "Preview a theme with its text contrast. Apply it to the example or cancel without changing the saved tokens.",
    api: {
      ThemePicker:
        "Pass appColor, the current teamColor, value and onValueChange. App and team choices use the keys app and team. Add named options with six-digit colors. The team choice falls back to appColor when unavailable. Applying returns the choice and complete palette for your page.",
    },
  },
] as const satisfies readonly Example[];
