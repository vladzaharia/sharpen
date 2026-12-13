import type { Example } from "../catalog";

export const examples = [
  {
    id: "playbook-files",
    title: "Playbook files",
    file: "PlaybookFiles.tsx",
    usage:
      "Use Left and Right to close and open folders. Choose a play with Enter. Resize with the arrow buttons, drag the divider or focus it and press Enter to collapse or restore the files.",
    api: {
      Tree: "Provide label and nested BranchOption items. files shows folders. Pass a leaf ID to value or defaultValue and listen to onValueChange. Control branch IDs with expanded, defaultExpanded and onExpandedChange. Disabled branches lock their children.",
      SplitPane:
        "Pass primary and secondary content with primaryLabel and secondaryLabel. size, defaultSize and onSizeChange use the primary percentage, from 20 to 80 or 0 to collapse. Arrow keys adjust by 5. Home collapses and End maximizes. In narrow layouts the first pane has its own disclosure.",
    },
  },
  {
    id: "line-totals",
    title: "Scoring by line",
    file: "DivisionTotals.tsx",
    usage:
      "Expand a line from its first cell with Enter. Use the arrows between cells. Control+End moves to the last visible result.",
    api: {
      TreeGrid:
        "Pass label, rows, columns, a unique string rowKey function and childrenOf for nested rows. expanded or defaultExpanded takes row IDs. onExpandedChange receives the open rows. Use read-only cells.",
    },
    types: {
      BranchColumn:
        "Give each column a unique key, a heading label and a cell function for the row type. Set numeric for aligned figures. The first column names each row.",
    },
  },
  {
    id: "bench-picks",
    title: "Next shift",
    file: "BenchPicks.tsx",
    usage:
      "Move with the arrows and toggle a player with Space. Control+A toggles all available skaters. Kim stays on the ice.",
    api: {
      GridList:
        "Pass label and ChoiceOption items. columns limits the number per row. Supply value or defaultValue and onValueChange as a string, or a string array with multiple. name submits one entry per selection, including locked choices. disabled omits the whole grid.",
    },
  },
  {
    id: "sharpen-queue",
    title: "Sharpening order",
    file: "SharpenQueue.tsx",
    usage:
      "Move a pair earlier or later, then finish the first pair to add it to the history.",
    api: {
      Queue:
        "Supply a label and ordered items. Apply the updated order in onValueChange. The same button keeps focus after a move, even at the end of the list.",
      Timeline:
        "Provide a label and items in reading order. The optional time appears beside each event.",
    },
    types: {
      BoardItem:
        "Use a unique id and an accessible label. Set content for a custom display. disabled locks the item and blocks swaps across it.",
      TimelineItem:
        "Set id and label. Add when for a time or sequence number and content for details. Set current on the active step.",
    },
  },
  {
    id: "prep-board",
    title: "Game prep",
    file: "PrepBoard.tsx",
    usage:
      "Open a task’s move menu to reorder it or send it to the end of another lane. Escape cancels the move.",
    api: {
      Kanban:
        "Pass label, lanes and onValueChange. Store the returned lanes together so the task stays in one lane. Keep task IDs unique across the board.",
    },
    types: {
      BoardLane:
        "Set a unique id, a label and an array of BoardItem entries in items. Use disabled to lock the entire lane against incoming and outgoing moves.",
    },
  },
  {
    id: "game-schedule",
    title: "Penalty box shifts",
    file: "GameSchedule.tsx",
    usage: "Add overtime to see who covers the fourth period.",
    api: {
      ScheduleStrip:
        "Pass label, unique slot names in slots and tasks. Rows appear in start order with a written range. Invalid or missing slots leave a task unscheduled.",
    },
    types: {
      ScheduleTask:
        "Provide id, label and the one-based start and end slot numbers. Both endpoints count.",
    },
  },
  {
    id: "staff-chart",
    title: "Coaching staff",
    file: "StaffChart.tsx",
    usage:
      "Read each coach before their reports, including in the stacked phone layout.",
    api: {
      OrgChart:
        "Pass label and nested BranchOption items. Each value identifies one person. Show their label or supply content for a custom entry. Group direct reports under children.",
    },
  },
  {
    id: "practice-notes",
    title: "Practice stations",
    file: "PracticeNotes.tsx",
    usage:
      "Check off each station down the column before moving across to the next one.",
    api: {
      Masonry:
        "Supply a label and a child per item. Keep related content together in one child. Columns preserve source and tab order and collapse to a single list when space is tight.",
    },
  },
] as const satisfies readonly Example[];
