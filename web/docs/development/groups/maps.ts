import type { Example } from "../catalog";

export const examples = [
  {
    id: "rink-access",
    title: "Arena plan",
    file: "ArenaPlan.tsx",
    usage:
      "Pair a floor plan with a named list. The list stays in reading order as the plan resizes.",
    api: {
      VenueMap:
        "Pass label, places, value and onValueChange. Supply a noninteractive image or SVG as children. Match aspect to the image width divided by height. Nearby pins share one target that cycles through them. Use name to include a radio value in a form. Pass disabled or an empty message when needed.",
    },
    types: {
      MapPlace:
        "Each id must be unique. Set label and optional detail. x and y are percentages from the left and top edges, from 0 to 100. The list retains places outside the plan.",
    },
  },
  {
    id: "breakout-drills",
    title: "Playbook",
    file: "PlayBook.tsx",
    usage: "Let readers move one page at a time, or print the entire book.",
    api: {
      Book: "Pass label, pages, the current one-based page and onPageChange. Supply an optional cover or empty message. Rendered HTML contains every page before hydration and in print.",
      BookCover:
        "Supply a title and optional edition. An optional illustration goes in children. Keep all meaning in the text.",
    },
    types: {
      BookPage:
        "Provide a stable id, title and content. Every page stays mounted, so keep element IDs unique across pages.",
    },
  },
] as const satisfies readonly Example[];
