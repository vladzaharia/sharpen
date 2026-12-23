import type { Example } from "../catalog";

export const examples = [
  {
    id: "dialogs",
    title: "Dialogs",
    file: "TeamNote.tsx",
    usage:
      "Mount a layer while open. Tab stays inside it. Escape, Back and a pull down close it, and focus returns to the control it came from. A question starts on its safe button. Say what was done in the past tense, with Undo only for what can be taken back. Ctrl+Z and Cmd+Z do the same.",
    api: {
      Modal:
        "LayerProps require title, children and onClose. A sheet on a phone, a dialog in the middle of a wider screen. Set wide for more room there.",
      Sheet:
        "Accepts LayerProps. It stands on the lower edge and becomes a pane on the right of a wide screen, with everything in it kept.",
      ConfirmDialog:
        "Write the title as the question and pass confirm, onConfirm and onClose. Name both ways with confirm and cancel. Use the danger tone for what is gone for good. Add children, paint, busy, disabled or error as needed.",
      toast:
        "toast(title, tone?, options?). Use success, neutral or error. Options are undo, a sign in place of the check mark and a scope. Keep the same scope for a request and its retries.",
      clearToasts:
        "Pass a scope to clear the message of one request, or nothing to clear all when the page closes.",
    },
    types: {
      ToastOptions: "Pass undo, sign and scope as needed.",
      LayerProps:
        "Give the head a paint, a sign and one short fact. Pass a picture or a drawing as fill to run it up to the head, and keep its upper left corner free. While busy the layer stays open. Set initialFocus to a ref inside the layer.",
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
