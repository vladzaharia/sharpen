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
      MenuGroup:
        "Pass label and related menu children. The heading stays outside the keyboard order.",
      MenuItem:
        "Pass children and onClick. Use disabled to block activation and destructive for a removal.",
      Submenu:
        "Use label for the parent item and children for its choices. Supports disabled and the same placement options as Menu.",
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
      Tooltip:
        "Pass a named, focusable trigger and noninteractive children. Use side and align for placement. Keep the action usable without the tip.",
      Stepper:
        "Pass label, unique step names in steps and the one-based current step. Keep navigation in separate controls.",
    },
  },
  {
    id: "line-notes",
    title: "Line notes",
    file: "LineNotes.tsx",
    usage:
      "Arrow keys move focus. Enter or Space changes panels. Switching panels preserves drafts.",
    api: {
      Tabs: "Pass label and items. Supply defaultValue or control value with onValueChange. Enable activateOnFocus for immediate selection.",
    },
    types: {
      TabItem:
        "Each item has a unique string value, label, panel and optional disabled flag. A type parameter can restrict the value to known names.",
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
      Breadcrumbs:
        "Pass ancestor links as children and current for the last item. Supply label to name the navigation.",
      Pagination:
        "Pass page, pageCount and an optional label. Supply onPageChange for local updates or href as a function from a page number to a URL.",
    },
  },
  {
    id: "order-jersey",
    title: "Multi-step form",
    file: "JerseyOrder.tsx",
    usage:
      "Give each step stable fields. Keep jersey numbers as text so 00 survives review.",
    api: {
      Wizard:
        "Pass label, steps, a finish button label and onComplete for the final FormData. Back preserves prior values. Supply busy while saving, back and next to translate, or onStepChange for one-based progress.",
    },
    types: {
      WizardStep:
        "Each step has a unique id, a label and children. Set disabled to block progression during a check.",
    },
  },
  {
    id: "rink-walk",
    title: "Guided tour",
    file: "RinkWalk.tsx",
    usage:
      "Mount a tour beside visible controls. Moving between stops leaves the controls unchanged.",
    api: {
      GuidedTour:
        "Supply steps, a one-based current position, onStepChange, a returnFocus ref and onClose. Unmount when closed. onClose receives true only when the last step is completed. Use labels to translate actions and position.",
    },
    types: {
      TourStep:
        "Provide a target ref and a title. Add content for a short instruction.",
    },
  },
] as const satisfies readonly Example[];
