import type { Example } from "../catalog";

export const examples = [
  {
    id: "locker-cards",
    title: "Locker cards",
    file: "LockerCards.tsx",
    usage:
      "Change teams to update the room and times together. The details drop below the card when the columns no longer fit.",
    api: {
      Container:
        "Center a section with max as a CSS width. Set inset for horizontal page padding.",
      Stack:
        "Lay out children vertically. Set gap, align across the stack and justify along it.",
      Grid: "Use min for the smallest track as a CSS length or pixels. Set columns to cap the count and gap and align for spacing.",
      Center:
        "Center children with a gap. Set overlay to fill a positioned parent.",
      AspectRatio:
        "Reserve space with ratio as width divided by height. Images and video use fit of cover or contain.",
      Divider:
        "A horizontal rule by default. Use vertical orientation inside an Inline. Set decorative to hide a visual rule from assistive technology.",
      Item: "Pair a name with optional lead content and a separate action. Children appear below the name.",
      DescriptionList:
        "Group KeyValue children. Set stacked for one column even in wide containers.",
      KeyValue:
        "Supply a label and its value as children. Each pair preserves the term and definition in reading order.",
    },
    types: {
      LayoutGap: "Choose none, xs, sm, md or lg for the gap between children.",
    },
  },
  {
    id: "team-colors",
    title: "Team colors",
    file: "TeamColor.tsx",
    also: ["Stack"],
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
    also: ["Stack"],
    usage:
      "Check riders to change the passenger list. Open a name to review the pickup or switch stops without changing the selection.",
    api: {
      Inline:
        "Arrange children across a line with gap, align and justify. Set wrap to false only when the content fits.",
      RowList:
        "Pass label and ListRow children. Declare optional columns with cells. Set ordered for a numbered list. List props and ref go on the ul or ol.",
      ListRow:
        "Pass name and optional meta. An open button or link receives the name as its contents. Supply check, lead, badge, action and menu to match the declared cells.",
      Avatar:
        "Pass name and an optional image src. Initials cover missing photos. Choose sm, md or lg for size. Set decorative beside a visible name.",
      AvatarGroup:
        "Pass label and keyed Avatar children. Set max to overlap a limited set with a button that reveals every name.",
      Person:
        "Pair name, src and size with an optional action. Children provide a second line.",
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
    also: ["Inline"],
    usage:
      "Animate the changed value in place. Reduced motion keeps the same result without movement.",
    api: {
      useChangeMotion:
        "useChangeMotion(value, kind) returns a ref for the changed element. Use count, pop, receipt or ice.",
    },
  },
  {
    id: "practice-times",
    title: "Practice times",
    file: "PracticeTimes.tsx",
    also: ["Stack", "Inline", "RowList", "ListRow"],
    usage:
      "Use the arrow keys, Home or End to move between filters. Delete, Backspace, Enter and Space remove the focused filter.",
    api: {
      Tag: "Pass children for a fixed tag. To allow removal, supply onRemove and a removeLabel that names the tag. Use disabled to block removal.",
      TagGroup:
        "Supply a label and keyed Tag children. Focus moves to a neighbor after removal. Pass fallbackFocus as a ref for the final removal.",
    },
  },
] as const satisfies readonly Example[];
