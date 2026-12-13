import type { Example } from "../catalog";

export const examples = [
  {
    id: "game-reply",
    title: "Game reply",
    file: "GameReply.tsx",
    usage:
      "Arrow keys change the selected reply. During a save, pass the last confirmed value and mark the new choice pending.",
    api: {
      AnswerControl:
        "Pass label, value, onChange and two or three options. Each AnswerOption needs a value and label. Set pending to the proposed value and disabled to block changes.",
      Panel:
        "Group related children. A title adds a heading with optional actions. Use className for layout.",
    },
    types: {
      AnswerOption:
        "Each choice has a string value and label. Keep values unique within the group.",
    },
  },
  {
    id: "tables-and-jerseys",
    title: "Tables and jerseys",
    file: "RollCall.tsx",
    usage:
      "Keep jersey numbers as strings. A missing number and an open spot have different meanings.",
    api: {
      Table:
        "Pass label, headers and rows. Each row needs a key and cells in header order, with an optional className. Add empty, numeric, wide or widths as needed.",
      JerseyDisc:
        "All props are optional. Pass number, size (JerseySize of 24, 32, 40, 44, 48 or 92), variant (JerseyVariant of default, me or gap) and rollCall (RollCall of notMarked, here, late, noShow or excused).",
      Badge:
        "Pass the exception or outcome as children. Choose any Tone for tone and an optional neutral, warning or danger fill.",
      Pending: "Set page to reserve space for a page load.",
      Empty:
        "State the fact as children. Include a heading or action when useful.",
    },
    types: {
      JerseySize: "Choose 24, 32, 40, 44, 48 or 92 pixels.",
      JerseyVariant:
        "Use default for a player, me for yourself and gap for an open spot.",
      RollCall: "Use notMarked, here, late, noShow or excused.",
    },
  },
] as const satisfies readonly Example[];
