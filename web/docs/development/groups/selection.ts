import type { Example } from "../catalog";

export const examples = [
  {
    id: "captain-list",
    title: "Choose a captain",
    file: "CaptainList.tsx",
    usage:
      "Type a name or use the arrows, Home and End to move through the groups. Press Space or Enter to choose.",
    api: {
      Listbox:
        "Pass label and options. Use value, defaultValue and onValueChange with a string, or a string array with multiple. Control+A toggles all available options in a multiple list. Set disabled to lock the list and omit it from form data. The ref points to the list.",
    },
    types: {
      SelectionOption:
        "Give each option a unique, nonempty value and a label. A listbox gathers peers by group. Add keywords for search or content for a noninteractive custom row. Set disabled to skip a choice.",
    },
  },
  {
    id: "invite-group",
    title: "Invite groups",
    file: "InviteGroup.tsx",
    usage:
      "Search for netminders or paste a comma-separated list of unique, available labels. Press Escape to close it. Coaches stay on the invite.",
    api: {
      MultiSelect:
        "Supply label, options and a string array through value or defaultValue. onValueChange receives selected IDs. Disabled choices and missing IDs stay locked. Customize the missing label with unknown. The input accepts id, ref and required. name submits each selection separately.",
    },
  },
  {
    id: "drill-tags",
    title: "Plan practice",
    file: "DrillTags.tsx",
    usage:
      "Press Enter or paste several drills separated by commas or new lines. Backspace in the empty input focuses the last removable tag. Delete removes it.",
    api: {
      TagField:
        "Set label, addLabel and name. Pass a string array to value or defaultValue. locked lists the tags to keep. onValueChange receives the trimmed, deduplicated entries. Optional required checks for a committed tag. Submit only after adding or clearing the current text.",
    },
  },
  {
    id: "player-transfer",
    title: "Line changes",
    file: "PlayerTransfer.tsx",
    usage:
      "Select one or more players with Space and activate Send on. Move them back with Call off.",
    api: {
      TransferList:
        "Give the two lists sourceLabel and targetLabel. Set label, options, addLabel and removeLabel. value, defaultValue and onValueChange use an array of destination IDs. name submits only those IDs. Disabled players stay put.",
    },
  },
  {
    id: "rink-path",
    title: "Pick a rink",
    file: "RinkPath.tsx",
    usage:
      "Change the district to clear the arena and pad. Complete the path to set the venue.",
    api: {
      Cascader:
        "Provide label, options and a levels array naming each native select. value, defaultValue and onValueChange follow the path from parent to child. name submits every segment of a completed path in order. Use required to demand a choice.",
    },
    types: {
      BranchOption:
        "Supply a unique value and label for each branch and leaf. Nest children for further choices. A disabled branch excludes its descendants.",
    },
  },
  {
    id: "club-tree",
    title: "Tournament teams",
    file: "ClubTree.tsx",
    usage:
      "Use Right and Left to open and close branches. Space checks a branch or team. Filter for owls to narrow the bulk action.",
    api: {
      CheckTree:
        "Pass label and options. Set searchLabel for filtering and allLabel for a bulk checkbox. Branch checks apply to matching, enabled leaves. defaultExpanded takes branch IDs. value, defaultValue, onValueChange and the repeated name use leaf IDs.",
    },
  },
  {
    id: "bench-mention",
    title: "Mention a player",
    file: "BenchMention.tsx",
    usage:
      "Type @sa, move with the arrows and press Enter to insert a handle at the cursor. Escape keeps the draft.",
    api: {
      MentionField:
        "Set label, name and options. Each value is a unique handle without @. Use letters, digits, underscores, hyphens or dots. The label is the display name. Pass the full text to value or defaultValue. onValueChange returns the updated text.",
    },
  },
] as const satisfies readonly Example[];
