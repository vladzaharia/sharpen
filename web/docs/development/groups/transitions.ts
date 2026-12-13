import type { Example } from "../catalog";

export const examples = [
  {
    id: "season-saves",
    title: "Season saves",
    file: "SeasonSaves.tsx",
    usage:
      "Add a save and undo it. Only changed digits move. The full tally is available to screen readers immediately.",
    api: {
      AnimatedNumber:
        "Pass value and optional Intl.NumberFormat locale and options. Use reserve to fit a wider number without printing extra digits. Pass motion={false} for a local opt-out.",
      useReducedMotion:
        "Read the current system preference, including changes while the page is open. Returns true during server rendering. All motion components honor the system preference even if motion is true.",
    },
  },
  {
    id: "penalty-box",
    title: "Penalty box",
    file: "PenaltyBox.tsx",
    usage:
      "Toggle the penalty to change the player count and show or remove the call. Keep controls outside changing content.",
    api: {
      Swap: "Set active to show children instead of fallback. Both inline details share one space sized to the larger one. Choose pop or receipt for effect.",
      Presence:
        "Control present around persistent children. A leaving detail becomes inert at once and unmounts after its last frame. Use keepMounted to retain state and space, onComplete for the settled boolean, and effect for receipt or pop. Set motion to false to finish immediately.",
    },
  },
  {
    id: "rink-ticker",
    title: "Score ticker",
    file: "RinkTicker.tsx",
    usage:
      "Switch periods and follow the same games. Use the buttons, arrow keys or a swipe to read the rest. Home and End reach the edges.",
    api: {
      Ticker:
        "Pass a label and ordered items. Changed readings move in place without advancing the strip. Use announce for polite updates, empty for missing results and motion={false} to stop movement.",
    },
    types: {
      TickerItem:
        "Supply a stable id, label and value as text. Add detail for the venue or time.",
    },
  },
  {
    id: "series-leaders",
    title: "Scoring leaders",
    file: "SeriesLeaders.tsx",
    usage:
      "Scroll the results out of view and back. Highlight the first arrival or each return.",
    api: {
      Reveal:
        "Wrap a result. It stays readable before it enters the viewport and without scripts. Set repeat to highlight each return, effect to receipt or pop, and motion to false for a still result.",
    },
  },
] as const satisfies readonly Example[];
