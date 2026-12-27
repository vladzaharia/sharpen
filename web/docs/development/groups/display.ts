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
        "Pass name and optional meta. An open button or link receives the name as its contents. Supply check, lead, badge, action and menu to match the declared cells. Pass item, the id of what the row stands for, when the name is not a string or can change.",
    },
    types: {
      RowCells:
        "Set check, lead, badge, action or last to true to reserve each column. The last column holds a menu or chevron.",
    },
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
  {
    id: "night-plan",
    title: "Practice plan",
    file: "NightPlan.tsx",
    usage: "Pick a step to light it.",
    api: {
      Facts:
        "Pass up to six facts, each with text and an optional sign, tone or href. A fact with an href is underlined.",
      PlanBar:
        "Pass label and parts with minutes and a name. Set state to done, now or free.",
      ToScale: "The same parts down the page. Add time and detail to a part.",
      Steps:
        "Pass label, items and the index of the current one. Add onPick to make steps pressable.",
    },
    types: {
      PlanPart: "Set minutes and name. time and detail show in ToScale.",
    },
  },
  {
    id: "pair-queue",
    title: "Sharpening queue",
    file: "PairQueue.tsx",
    usage:
      "Arrows walk the rows, Space ticks, Shift with an arrow ticks a stretch, Enter opens and Escape lets go.",
    api: {
      DataTable:
        "Pass label, columns and rows with cells in column order. Sorting is yours: pass sort and onSort. Add selected and onSelect for ticks, bulk for actions on them, onOpen for rows that open, none for an empty table, and fold for rows that read without column names in large text.",
      Toolbar: "Pass label. Buttons in ToolbarItem share one tab stop.",
      ToolbarItem: "Wrap one button.",
    },
    types: {
      DataColumn:
        "Set key and label. num sets figures to the end, sort makes the heading press, extra leaves the column out on a phone.",
      DataRow:
        "Set id and cells. name labels the row's checkbox, fixed leaves it out, and group names a stretch of rows once above it.",
      RowId: "A string or a number.",
      Sort: "A column key and ascending or descending.",
    },
  },
] as const satisfies readonly Example[];
