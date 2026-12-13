import type { Example } from "../catalog";

export const examples = [
  {
    id: "practice-plan",
    title: "Practice booking",
    file: "PracticePlan.tsx",
    usage:
      "Keep the main action as a form submit. Put alternatives in the adjacent menu.",
    api: {
      ButtonGroup:
        "Name related buttons with label. The orientation can be horizontal or vertical. Pass native fieldset props such as disabled. Each button remains a tab stop.",
      SplitButton:
        "Supply the main Button props, menuLabel and a menu of MenuItem or MenuLink children. The arrow never submits. disabled locks both controls.",
    },
  },
  {
    id: "board-tools",
    title: "Team notice",
    file: "BoardTools.tsx",
    usage:
      "Use one tab stop for a set of tools. Move with arrows, Home or End and activate the focused tool with Enter or Space.",
    api: {
      Toolbar:
        "Pass label and items. A tool with an icon shows its label as an accessible name. Set pressed on toggle tools. Choose horizontal or vertical orientation and optional loopFocus. A tool that disables itself retains focus until you leave it.",
    },
  },
  {
    id: "gear-count",
    title: "Pack the gear bag",
    file: "GearCount.tsx",
    usage:
      "Keep the most frequent actions first. Extra actions move to the menu as the available space changes.",
    api: {
      ActionBar:
        "Supply label and items in priority order. maxVisible caps the number of direct actions. The first stays visible. Set overflowLabel to name the menu.",
    },
    types: {
      ActionItem:
        "Give each action a stable id, label and optional decorative icon. Supply href for a destination or onSelect and optional disabled for a command.",
    },
  },
  {
    id: "drill-queue",
    title: "Practice drills",
    file: "DrillQueue.tsx",
    usage:
      "Keep the add menu beside the list as it grows. Reserve room for its floating button so no row loses its tap target.",
    api: {
      ActionList:
        "Pass label and items for a divided list of native links and buttons. The list uses the full available width.",
      FloatingActions:
        "Supply label and items for a sticky menu button. Override icon to replace the plus. Use defaultOpen or control open with onOpenChange.",
    },
  },
  {
    id: "rink-directory",
    title: "Locker assignments",
    file: "RinkDirectory.tsx",
    usage:
      "Follow the row to the locker assignment or open the entrance separately. The two controls have independent focus targets.",
    api: {
      LinkRow:
        "Pass href, link content as children and an optional action. The main anchor covers the row. Keep all secondary controls in action.",
      ActionLink:
        "Set href and native anchor props. Use the default inline style in prose or a Button variant such as primary or quiet for a larger destination.",
    },
  },
  {
    id: "line-export",
    title: "Share a line",
    file: "LineExport.tsx",
    usage:
      "Copy a line or save a small text file. For larger files, give ActionLink a URL and a native download attribute.",
    api: {
      CopyButton:
        "Set text, an optional button label as children and onCopied for a successful write. If clipboard permission fails, a read-only field offers manual copying.",
      DownloadLink:
        "Pass text, filename and optional format for plain text, CSV, calendar text or JSON. Uses a native download link that works without JavaScript.",
    },
  },
  {
    id: "bench-commands",
    title: "Period controls",
    file: "BenchCommands.tsx",
    usage:
      "Always offer a visible trigger for a shortcut. Keep search and keyboard selection inside the dialog.",
    api: {
      CommandPalette:
        "Mount when open with title, commands and onClose. Optionally set searchLabel and empty. Filter by label or keyword, move with arrow keys and choose with Enter. Disabled commands remain discoverable.",
      Shortcut:
        "Pass binding to show the keys together. Use aria-hidden inside a control that already exposes aria-keyshortcuts.",
      useShortcut:
        "Call with a binding, callback and optional enabled flag. The return value belongs on aria-keyshortcuts. Ignores repeat, composition, text editing and extra modifiers.",
    },
    types: {
      Command:
        "Supply id, label, onSelect and optional keywords and disabled. Selection closes the dialog before invoking the command.",
      ShortcutBinding:
        "Pass key, modifier and optional shift. Mod accepts either Control or Meta. Alt, Control and Meta match exactly.",
    },
  },
] as const satisfies readonly Example[];
