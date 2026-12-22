import type { Example } from "../catalog";

export const examples = [
  {
    id: "locker-cards",
    title: "Locker cards",
    file: "LockerCards.tsx",
    usage: "Change teams to update the room and times together.",
    api: {
      DescriptionList:
        "Group KeyValue children. Set stacked for one column even in wide containers.",
      KeyValue:
        "Supply a label and its value as children. Each pair preserves the term and definition in reading order.",
    },
  },
  {
    id: "team-colors",
    title: "Team colors",
    file: "TeamColor.tsx",
    also: ["DescriptionList"],
    usage:
      "Apply the entire palette to the root for overlays. Use --primary and --primary-ink together, --accent for links and --primary-edge on buttons. Size controls with --control-height and text with --text-md and --text-action.",
    api: {
      palette:
        'palette("#123664") returns CSS properties for a six-digit hex color. The fill stays exact while foregrounds and edges adapt.',
    },
  },
  {
    id: "carpool",
    title: "Carpool",
    file: "Carpool.tsx",
    usage:
      "Check riders to change the passenger list. Open a name to review the pickup or switch stops without changing the selection.",
    api: {
      RowList:
        "Pass label and ListRow children. Declare optional columns with cells. Set ordered for a numbered list. List props and ref go on the ul or ol.",
      ListRow:
        "Pass name and optional meta. An open button or link receives the name as its contents. Supply check, lead, badge, action and menu to match the declared cells.",
    },
    types: {
      RowCells:
        "Set check, lead, badge, action or last to true to reserve each column. The last column holds a menu or chevron.",
    },
  },
  {
    id: "motion",
    title: "Motion",
    file: "Attendance.tsx",
    usage:
      "Animate the changed value in place. Reduced motion keeps the same result without movement.",
    api: {
      useChangeMotion:
        "useChangeMotion(value, kind) returns a ref for the changed element. Use count, pop, receipt or ice.",
      useReducedMotion:
        "Read the current system preference, including changes while the page is open. Returns true during server rendering.",
    },
    also: ["KeyValue"],
  },
  {
    id: "sharpen-queue",
    title: "Sharpening order",
    file: "SharpenQueue.tsx",
    usage:
      "Move a pair earlier or later, then finish the first pair to add it to the history.",
    api: {
      Timeline:
        "Provide a label and items in reading order. The optional time appears beside each event.",
    },
    types: {
      TimelineItem:
        "Set id and label. Add when for a time or sequence number and content for details. Set current on the active step.",
    },
  },
  {
    id: "copy-roster",
    title: "Roster file",
    file: "CopyRoster.tsx",
    usage:
      "Select the plain text inside code. The caption and actions stay outside the selection.",
    api: {
      InlineCode:
        "Pass a string such as a branch, filename or identifier. Selecting the token selects its entire text.",
    },
  },
] as const satisfies readonly Example[];
