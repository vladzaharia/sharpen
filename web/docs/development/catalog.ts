import ui from "../../../packages/ui/package.json" with { type: "json" };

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
        "Pass label, value, onChange and two or three options. Each AnswerOption needs a value and label. Set pending to the proposed value and disabled to block changes.",
      Panel:
        "Group related children. A title adds a heading with optional actions. Use className for layout.",
    },
  },
  {
    id: "setup",
    title: "Setup",
    file: "main.tsx",
    usage: `Save the archive beside package.json. Add "@sharpen/ui": "file:./sharpen-ui-${ui.version}.tgz" to dependencies and install with React 19 and React DOM 19. Add data-sharpen-ui to the document root and a div with id="root" to the body.`,
    api: {
      ComponentProvider:
        "Use one React root and one ComponentProvider per page for overlays and notifications. Use createPortal from react-dom for other mount points. Keep main.tsx beside GameReply.tsx. Configure your bundler to resolve .woff2 URLs relative to styles.css.",
    },
  },
  {
    id: "sub-offers",
    title: "Sub offers",
    file: "SubOffer.tsx",
    usage:
      "Install lucide-react as a direct dependency for the reset icon. Choose a reply, then confirm it, fill the spot or simulate an error. Reset offer cancels the pending reply.",
    api: {
      Button:
        'Accepts native button props. The defaults are type="button" and variant="secondary". Other variants are primary, quiet, danger and ink. When a type="button" action disables itself, set aria-disabled="true" and omit onClick to keep focus.',
      IconButton: "Add a label to Button props and mark the icon decorative.",
      InFlight:
        "Pass the pending action as children. Keep its controls in place.",
      Failure:
        "Pass an Error as error. Supply a retry callback or a custom action that replaces Retry.",
      Notice:
        "Pass the message as children. The optional tone accepts any Tone (neutral, success, warning or error). Errors interrupt as alerts.",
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
        "Pass label and one child that accepts id, aria-invalid and aria-describedby. Add error, suffix or className as needed.",
      Options:
        "Pass native select props and options with id and name. Set empty to label a blank choice.",
      SelectField:
        "Pass label, options, value and onValueChange. Each SelectOption takes value, label and optional content. Optional props include name, required, disabled, empty, hideLabel, renderValue and className.",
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
        "LayerProps require title, children and onClose. Optional props include busy, initialFocus, footer, titleContent, className and wide.",
      Sheet:
        "Accepts LayerProps for a bottom sheet. Pass a ref to initialFocus to choose the first focus target.",
      ConfirmDialog:
        "Pass title, confirm, onConfirm and onClose. Choose a primary or danger tone. Add children, cancel, busy, disabled or error as needed.",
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
        "Pass label, headers and rows. Each row needs a key and cells in header order, with an optional className. Add empty, numeric, wide or widths as needed.",
      JerseyDisc:
        "All props are optional. Pass number, size (JerseySize of 24, 32, 40, 44, 48 or 92), variant (JerseyVariant of default, me or gap) and rollCall (RollCall of notMarked, here, late, noShow or excused).",
      Badge:
        "Pass the exception or outcome as children. Choose any Tone for tone and an optional neutral, warning or danger fill.",
      Pending: "Set page to reserve space for a page load.",
      Empty:
        "State the fact as children. Include a heading or action when useful.",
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
        "Pass label and children. Add header, dock, skipTo or native main props as needed. The skip target defaults to app-content.",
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
