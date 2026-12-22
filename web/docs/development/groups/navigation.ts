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
] as const satisfies readonly Example[];
