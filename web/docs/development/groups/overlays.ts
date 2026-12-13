import type { Example } from "../catalog";

export const examples = [
  {
    id: "bench-menu",
    title: "Move a skater",
    file: "BenchMenu.tsx",
    usage:
      "Open the same choices with a right click, long press, Shift+F10 or the visible menu button.",
    api: {
      ContextMenu:
        "Pass the target as children, a label for its menu button and menu content made from MenuItem, MenuLink or Submenu. Keep editable controls outside the target.",
    },
  },
  {
    id: "reserve-rink",
    title: "Rink hold",
    file: "ReserveRink.tsx",
    usage:
      "For a hover card, set openOnHover on Popover with a trigger. Set delay and closeDelay in milliseconds. Keep the button available to tap or press with Enter.",
    api: {
      Popconfirm:
        "Use for a reversible choice beside its trigger. Supply title, confirm, open, onOpenChange and onConfirm. Close on success. Set busy while saving or error on failure. Cancel gets focus first.",
    },
  },
  {
    id: "archive-line",
    title: "Remove a line",
    file: "ArchiveLine.tsx",
    usage:
      "Reserve exact typing for high-impact changes. Check permissions and the current record again when saving.",
    api: {
      NameConfirmation:
        "Mount while open. Pass title, name, confirm, onClose and onConfirm. A match includes case and spaces. Changing name clears the entry. Optional busy, disabled and error work like ConfirmDialog.",
    },
  },
  {
    id: "squad-sidebar",
    title: "Team rosters",
    file: "SquadSidebar.tsx",
    usage:
      "Keep the selection in the page when the side panel becomes a drawer. Close the drawer once a team is chosen.",
    api: {
      Sidebar:
        "Pass title, panel and main content as children. The panel can be a node or a function receiving close. Below 34rem of available width the panel opens in a Sheet.",
      ShowMore:
        "Place similar items directly inside. initial sets the visible count, defaulting to three. Override more and less for custom labels. The native disclosure also works without scripts.",
    },
  },
  {
    id: "practice-journal",
    title: "Practice plan",
    file: "PracticeJournal.tsx",
    usage:
      "Keep destinations above the list while it scrolls. Give each heading an id and tabIndex of −1 to receive focus.",
    api: {
      SkipLink:
        "Supply a destination id as to and an optional label as children. Keyboard focus reveals the link.",
      JumpList:
        "Pass label and items with id and label. The current URL fragment marks the active destination. Set current to an id for a controlled selection.",
      ScrollArea:
        "Give the scrollport a label. Optional header and footer stay visible outside the scrollport. Native div props and ref reach the viewport. className styles the outer container.",
    },
  },
  {
    id: "period-tools",
    title: "Game controls",
    file: "PeriodTools.tsx",
    usage:
      "Place tools in a separate part of the page while retaining their React context. Arrow keys move between menus and Escape closes one layer at a time.",
    api: {
      Portal:
        "Pass a DOM node as container, or null until the node exists. Omit container for the document body. Mount under the same ComponentProvider.",
      FloatingPanel:
        "Pass title, a named button as trigger and content as children. The opener sticks to its section. Configure side and align. Pass defaultOpen or control open with onOpenChange.",
      Menubar:
        "Pass label and items to group menus in a single tab stop. orientation defaults to horizontal. Set loopFocus to false to stop at either end.",
    },
    types: {
      MenubarItem:
        "Each menu needs a stable id, a label and menu children. Set disabled to prevent opening it.",
    },
  },
] as const satisfies readonly Example[];
