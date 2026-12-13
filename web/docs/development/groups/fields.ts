import type { Example } from "../catalog";

export const examples = [
  {
    id: "camera-settings",
    title: "Ranges and dials",
    file: "CameraSettings.tsx",
    usage:
      "Drag, tap, use the step buttons or press arrow keys. Home and End move to the limits.",
    api: {
      RangeSlider:
        "Supply label, an ordered pair as value, onValueChange and optional min, max, step and format. The two thumbs stay in order. A shared name submits both values in order.",
      Dial: "Pass label, value and onValueChange. Set mode to angle for a full turn or knob for a partial arc. Set min, max and step for your scale, and format for units.",
    },
  },
  {
    id: "access-sample",
    title: "Codes and passwords",
    file: "AccessSample.tsx",
    usage:
      "Use made-up values only. Paste a six-digit code with spaces. The sample counts distinct words for the meter and checks the format locally.",
    api: {
      CodeInput:
        "Wrap in Field. Pass the digit string as value and update it with onValueChange. Set digits for a length other than six. Uses one native input with one-time-code autocomplete.",
      PasswordInput:
        "Wrap in Field. Accepts native input props and an optional strength supplied by your password checker. The visibility button preserves the value.",
    },
    types: {
      PasswordStrength:
        "Supply a score from 0 to 4 and a short label that explains the result.",
    },
  },
  {
    id: "rink-contact",
    title: "Contact and address",
    file: "RinkContact.tsx",
    usage:
      "Combine the phone mask with native email and URL validation. Use address autocomplete tokens that fit your country.",
    api: {
      MaskedInput:
        "Supply a mask with # for each digit and punctuation between groups. Pass plain digits as value and accept digits in onValueChange. FormData contains the formatted text. Use type tel for phone entry or password to conceal a private number.",
    },
  },
  {
    id: "rental-rate",
    title: "Rates and totals",
    file: "RentalRate.tsx",
    usage:
      "Try a fictional card number. Use arrow keys or the step buttons to adjust the rate. Focus the total to select it for copying.",
    api: {
      MoneyInput:
        "Pass currency and a decimal string as value. onValueChange receives the draft and an exact integer in minor units, or null when empty or invalid. Express min, max and step in minor units. Use stepLabel to distinguish button pairs.",
    },
  },
  {
    id: "practice-details",
    title: "Edits and ratings",
    file: "PracticeDetails.tsx",
    usage:
      "Save a draft or press Escape to cancel. Choose stars with the arrow keys.",
    api: {
      InlineEdit:
        "Supply label, value and onCommit. Add options with id and name for a select. Return a message from validate to keep the draft open. A rejected onCommit promise lets the user retry.",
      Rating:
        "Pass label, value and onValueChange. Ratings start at one. Use null for no rating, count to change the scale and name for form submission.",
    },
  },
  {
    id: "lineup-import",
    title: "JSON validation",
    file: "LineupImport.tsx",
    usage:
      "Try malformed JSON, then a list containing a number. A rejected draft leaves the applied lineup unchanged.",
    api: {
      JsonInput:
        "Pass the source text as value and use onValueChange to keep every edit. Wrap in Field inside Form. Adapt a schema or resolver through validate, which receives parsed data and returns a message or undefined.",
    },
  },
] as const satisfies readonly Example[];
