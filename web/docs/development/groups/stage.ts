import type { Example } from "../catalog";

export const examples = [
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
] as const satisfies readonly Example[];
