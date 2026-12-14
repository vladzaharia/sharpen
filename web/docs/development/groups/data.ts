import type { Example } from "../catalog";

export const examples = [
  {
    id: "scoring-race",
    title: "Scoring leaders",
    file: "ScoringRace.tsx",
    usage: "Sort by points, hide games played or search by name.",
    api: {
      DataTable:
        "Pass label, rows, columns and a stable rowKey. searchLabel filters visible values unless you supply matches. Set columnsLabel for a chooser and defaultHidden for initial keys. groupBy labels row groups and details renders an expandable row. pageSize limits the page. Use stickyHeader for a bounded view. Set pin to start, end or both. Pinned edges release when space runs short.",
    },
    types: {
      DataColumn:
        "Each column needs a unique key, label and value accessor. The first column identifies the row. Supply render for custom content, numeric for alignment, sortable for header controls and compare for a custom order. Set hideable to false to keep a column visible.",
      DataSort:
        "Pass a column key and direction of ascending or descending. Use defaultSort for the starting order, or control sort with onSortChange. A null sort restores source order.",
    },
  },
  {
    id: "tournament-list",
    title: "Division entries",
    file: "TournamentList.tsx",
    also: ["DataTable"],
    usage:
      "Open a team for its captain. Select this page preserves the other page and any locked teams.",
    api: {},
    types: {
      DataSelection:
        "Set selection on DataTable with a value of selected row keys, an onValueChange callback and an optional disabled predicate. The header checkbox changes only the enabled rows on the current page.",
    },
  },
  {
    id: "draft-board",
    title: "Draft order",
    file: "DraftBoard.tsx",
    usage:
      "Use arrows, Home, End and Page Up or Down. Control+End jumps to the last draft pick. Edit the club to transfer a pick.",
    api: {
      DataGrid:
        "Pass label, columns, rows and a unique stable rowKey. The row heading comes first. Grid cells share one tab stop. pin accepts start, end or both. Use virtual for long sheets. The viewport measures visible rows and keeps the focused row mounted. Keep controls inside editors.",
    },
  },
  {
    id: "line-editor",
    title: "Practice lineup",
    file: "LineEditor.tsx",
    also: ["DataGrid"],
    usage:
      "Click a practice value or press Enter or F2 to edit. Escape cancels. The goalie’s position stays locked.",
    api: {},
    types: {
      GridColumn:
        "Set key, label and value. Optional render formats the value. Pass editor for named form controls and save for a callback receiving the row and FormData. validate can return an error. A rejected save keeps the draft for retry. Use readOnly to lock individual rows.",
    },
  },
  {
    id: "older-games",
    title: "More results",
    file: "OlderGames.tsx",
    usage:
      "Request older games, simulate an error and retry. Receive scores appends both games and keeps the button focused.",
    api: {
      LoadMore:
        "Supply shown and total, or shown and hasMore for an unknown total. Pass onLoad and manage pending and error in the caller. Customize label and use ref to return focus. The disabled button stays mounted through the last page.",
    },
  },
] as const satisfies readonly Example[];
