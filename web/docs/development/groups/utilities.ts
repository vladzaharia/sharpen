import type { Example } from "../catalog";

export const examples = [
  {
    id: "game-formats",
    title: "Game details",
    file: "GameFormats.tsx",
    usage:
      "Change the language, time zone or units for one game. This region shares the page’s ComponentProvider. Relative time uses the same locale and clock zone.",
    api: {
      LocaleProvider:
        "Nest under ComponentProvider. Set locale, timeZone or direction for a region. It sets lang and dir and shares reading direction with menus and other controls. Defaults are en-US and America/Los_Angeles.",
      useLocale:
        "Read the nearest locale, direction and timeZone. Pass locale and timeZone to RelativeTime or to controls that take explicit settings.",
      FormatNumber:
        "Pass a number or bigint as value. Supply Intl.NumberFormat options for currency, units, percent or precision. The value is isolated from adjacent bidirectional text.",
      FormatBytes:
        "Pass a nonnegative integer byte count as value. Decimal units follow the locale. Set binary for IEC units such as MiB. Set digits from 0 to 6 for the maximum number of decimal places.",
      FormatDate:
        "Set at to epoch seconds. The server shows the date and time in the requested zone or an explicit fallback. The browser applies Intl.DateTimeFormat options after hydration. Override timeZone for a single instant.",
    },
    types: {
      LocaleSettings:
        "The resolved language tag, ltr or rtl direction and time zone of the nearest provider.",
    },
  },
  {
    id: "bag-check",
    title: "Equipment checklist",
    file: "BagCheck.tsx",
    usage:
      "Find the first missing item. At wider sizes the checklist uses two columns. The focus action respects reduced motion. Use keyed lists for repeated controls.",
    api: {
      EnvironmentProvider:
        "Set root to an element, document or shadow root for scoped queries. Pass null until the host mounts. The environment defaults to the current document.",
      useEnvironment:
        "Return the scoped root, its document and its window. Before hydration or while the host is missing, return null.",
      ClientOnly:
        "Pass a child function to defer browser access until hydration. It receives the active environment. Provide a fallback for the server and the first client render.",
      useMediaQuery:
        "Pass a media query string and optional boolean fallback. It listens to the scoped window and returns the fallback during server rendering. Use CSS for styling alone.",
      useContainerQuery:
        "Pass a minimum content width in CSS pixels and an optional boolean fallback. Attach the returned ref to a stable container. The second tuple value tracks whether its inline size meets the minimum.",
    },
    types: {
      BrowserEnvironment:
        "The current root, owner document and browser window. Keep lookups in root when an embedded view has its own controls.",
    },
  },
  {
    id: "starter-choice",
    title: "Starting goalie",
    file: "StarterChoice.tsx",
    usage:
      "Choose a starter. Press the same button to clear the choice. Home and End focus the first and last goalies. Escape returns to the selected goalie.",
    api: {
      VisuallyHidden:
        "Provide a text alternative or extra context in the accessible name. Content stays in the accessibility tree. A focusable child becomes visible on focus.",
      Slot: "Pass one element that forwards its props and ref. The child keeps its DOM node. Its handler runs first and can call preventDefault to cancel the outer action.",
      mergeProps:
        "Combine two sets of native element props. Set the element type for TypeScript. Later props take precedence. Classes, style, description IDs, handlers and refs are composed. Handlers run from right to left.",
    },
  },
] as const satisfies readonly Example[];
