type PublicName = keyof typeof import("@sharpen/ui");
type Example = {
  id: string;
  title: string;
  file: string;
  usage: string;
  api: Partial<Record<PublicName, string>>;
};

export const examples = [
  {
    id: "game-reply",
    title: "Game reply",
    file: "GameReply.tsx",
    usage:
      "Arrow keys change the selected reply. During a save, pass the last confirmed value and mark the new choice pending.",
    api: {
      AnswerControl:
        "label, options, value, onChange, pending?, disabled?. Supply two or three AnswerOption items with value and label.",
      Panel:
        "children, title?, actions?, className?. Group related rows under one heading.",
    },
  },
  {
    id: "setup",
    title: "Setup",
    file: "main.tsx",
    usage:
      'Install the archive with React 19 and React DOM 19. Set data-sharpen-ui on the document root and add a div with id="root". Place both files together. Keep the stylesheet’s relative font URLs.',
    api: {
      ComponentProvider:
        "children. Wrap each React root once to support overlays and notifications.",
    },
  },
  {
    id: "sub-offers",
    title: "Sub offers",
    file: "SubOffer.tsx",
    usage:
      "Choose a reply, then confirm it, fill the spot or simulate an error. Reset offer cancels the pending reply.",
    api: {
      Button:
        'Native button props, variant? (primary, secondary, quiet, danger or ink). Defaults to type="button" and secondary.',
      IconButton:
        "Button props and a required label. Hide the decorative icon from assistive technology.",
      InFlight:
        "children. Announce the pending action and keep its controls in place.",
      Failure:
        "error (Error), retry?, action?. An explicit action replaces Retry.",
      Notice:
        "children, tone? (neutral, success, warning or error). Errors interrupt as alerts.",
    },
  },
  {
    id: "forms",
    title: "Forms",
    file: "RosterEntry.tsx",
    usage:
      "Submit an empty number to focus the first invalid field. Use arrow keys and Enter to choose a position. Escape returns to the trigger.",
    api: {
      Form: "Native form props. Checks constraints before calling onSubmit.",
      Field:
        "label, children, error?, suffix?, className?. Supply one control that accepts id, aria-invalid and aria-describedby.",
      Options:
        "Native select props, options with id and name, empty? for an initial blank choice.",
      SelectField:
        "label, options, value, onValueChange, name?, required?, disabled?, empty?, hideLabel?, renderValue?, className?. Each SelectOption takes value, label and optional content.",
      toast:
        "toast(title, tone?, scope?). Use success, neutral or error and keep the same scope for retries.",
      clearToasts:
        "clearToasts(scope?) clears one operation or all notifications when omitted.",
    },
  },
  {
    id: "dialogs",
    title: "Dialogs",
    file: "TeamNote.tsx",
    usage:
      "Mount a layer while open. Tab stays inside it and Escape closes it. A destructive confirmation starts on Cancel.",
    api: {
      Modal:
        "LayerProps include title, children, onClose, busy?, initialFocus?, footer?, titleContent?, className? and wide?.",
      Sheet:
        "LayerProps for a bottom sheet. Use initialFocus to choose the first focus target.",
      ConfirmDialog:
        "title, confirm, onConfirm, onClose, children?, cancel?, tone? (primary or danger), busy?, disabled?, error?.",
    },
  },
  {
    id: "tables-and-jerseys",
    title: "Tables and jerseys",
    file: "RollCall.tsx",
    usage:
      "Keep jersey numbers as strings. A missing number and an open spot have different meanings.",
    api: {
      Table:
        "label, headers, rows with key, cells and optional className, empty?, numeric?, wide?, widths?. Match cell and header order.",
      JerseyDisc:
        "number?, size? (24, 32, 40, 44, 48 or 92), variant? (default, me or gap), rollCall? (notMarked, here, late, noShow or excused).",
      Badge:
        "children, tone? (neutral, success, warning or error), fill? (neutral, warning or danger). Mark an exception or outcome.",
      Pending: "page? reserves space for a page load.",
      Empty:
        "children, heading?, action?. State the fact and offer a way forward.",
    },
  },
  {
    id: "team-colors",
    title: "Team colors",
    file: "TeamColor.tsx",
    usage:
      "Apply the entire palette to the root for overlays. Use --primary and --primary-ink together, --accent for links and --primary-edge on buttons. Size controls with --control-height and text with --text-md and --text-action.",
    api: {
      palette:
        'palette("#123664") returns CSS properties for a six-digit hex color. The fill stays exact while foregrounds and edges adapt.',
    },
  },
  {
    id: "motion",
    title: "Motion",
    file: "Attendance.tsx",
    usage:
      "Animate the changed value in place. Reduced motion keeps the same result without movement.",
    api: {
      useChangeMotion:
        "useChangeMotion(value, kind) returns a ref for the changed element. Use count, pop, receipt or ice.",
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
        "label, header?, children, dock?, skipTo? and native main props. The skip target defaults to app-content.",
      FrameHeader:
        "Native header props. Keep the app identity and navigation together.",
      FramePage: "Native div props. The default id is app-content.",
      AppNav:
        'label and children. Indicate the current page with aria-current="page".',
    },
  },
] as const satisfies readonly Example[];

export type FileName = (typeof examples)[number]["file"];
export type Sources = Record<FileName, string>;
