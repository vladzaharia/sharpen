import type { Example } from "../catalog";

export const examples = [
  {
    id: "dialogs",
    title: "Dialogs",
    file: "TeamNote.tsx",
    usage:
      "Mount a layer while open. Tab stays inside it and Escape closes it. A destructive confirmation starts on Cancel.",
    api: {
      Modal:
        "LayerProps require title, children and onClose. Optional props include busy, initialFocus, footer, titleContent, className and wide.",
      Sheet:
        "Accepts LayerProps for a bottom sheet. Pass a ref to initialFocus to choose the first focus target.",
      ConfirmDialog:
        "Pass title, confirm, onConfirm and onClose. Choose a primary or danger tone. Add children, cancel, busy, disabled or error as needed.",
    },
    types: {
      LayerProps:
        "Use title, children and onClose for both layers. Set initialFocus to a ref inside the layer.",
    },
  },
  {
    id: "app-frame",
    title: "App frame",
    file: "TeamFrame.tsx",
    usage:
      "Render a single frame at the root of an app. In this preview, pass a function to onExit to return to the guide.",
    api: {
      Frame:
        "Pass label and children. Add header, dock, skipTo or native main props as needed. The skip target defaults to app-content.",
      FrameHeader:
        "Native header props. Keep the app identity and navigation together.",
      FramePage: "Native div props. The default id is app-content.",
      PageHeading:
        "Set title and, when it helps identify the subject, leading. The page actions wrap after the heading.",
      AppNav:
        'label and children. Indicate the current page with aria-current="page".',
    },
  },
  {
    id: "lineup-actions",
    title: "Captain selection",
    file: "LineupActions.tsx",
    usage:
      "Use a link for a destination and an item for an action. Mount a confirmation beside the menu so it keeps focus when the menu closes.",
    api: {
      Menu: "Pass label, a button element as trigger and menu children. Set open and onOpenChange or defaultOpen. Options include disabled, side, align and a popup className or ref.",
      MenuLink:
        "Set href and children or render a router link that forwards native anchor props and its ref. Mark the current page with aria-current.",

      MenuItem:
        "Pass children and onClick. Use disabled to block activation and destructive for a removal.",
    },
  },
  {
    id: "game-tour",
    title: "Tour invitation",
    file: "GameTour.tsx",
    usage:
      "An invitation can open beside an existing action without moving focus. Set initialFocus to false and handle dismissal in onOpenChange.",
    api: {
      Popover:
        "Pass label and children. Use a button as trigger or pass an anchor ref with open and onOpenChange. Supports defaultOpen, side, align, className and a popup ref. initialFocus and finalFocus accept a boolean or a ref.",
    },
  },
  {
    id: "rink-entrances",
    title: "Rink entrances",
    file: "RinkDoors.tsx",
    usage:
      "Native summaries work with scripting disabled. A nested disclosure stays independent of its parent group.",
    api: {
      Accordion:
        "Pass label and Disclosure children. Set multiple to let readers keep several sections open.",
      Disclosure:
        "Pass summary, children and native details props, including open, onToggle and ref.",
    },
  },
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
    id: "period-tools",
    title: "Game controls",
    file: "PeriodTools.tsx",
    usage:
      "Place tools in a separate part of the page while retaining their React context. Arrow keys move through the menu and Escape closes it.",
    api: {
      Portal:
        "Pass a DOM node as container, or null until the node exists. Omit container for the document body. Mount under the same ComponentProvider.",
    },
  },
] as const satisfies readonly Example[];
