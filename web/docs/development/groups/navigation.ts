import type { Example } from "../catalog";

export const examples = [
  {
    id: "season-games",
    title: "Season games",
    file: "SeasonGames.tsx",
    usage:
      "Keep parent links in reading order. Use one-based pages to move through the schedule.",
    api: {
      Pagination:
        "Pass page, pageCount and an optional label. Supply onPageChange for local updates or href as a function from a page number to a URL.",
    },
  },
  {
    id: "find-subs",
    title: "Find subs",
    file: "FindSubs.tsx",
    usage:
      "Search by name and combine filters. Arrow keys move between positions and Space toggles one. Clear the search without changing the filters.",
    api: {
      SearchField:
        "Use label and native search props. The clear button and Escape clear the text, call onChange and keep focus in the field.",
      Toggle:
        "Pass a stable label as children. Use pressed or defaultPressed and onPressedChange for an independent on or off action.",
    },
  },
  {
    id: "game-filters",
    title: "Game filters",
    file: "GameFilters.tsx",
    usage:
      "Arrow keys move between the chips and Space presses one. Any number can be on.",
    api: {
      Chips:
        "Pass label, options, an array as value and onChange. The callback returns the chosen values in the order of the options. Set single for one at most. Each option takes a value, a label and an optional decorative sign.",
    },
  },
] as const satisfies readonly Example[];
