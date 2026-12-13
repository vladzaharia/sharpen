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
      AppNav:
        'label and children. Indicate the current page with aria-current="page".',
    },
  },
] as const satisfies readonly Example[];
