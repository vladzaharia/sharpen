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
  {
    id: "team-place",
    title: "Team place",
    file: "TeamPlace.tsx",
    usage:
      "Open a place with a band, then put its groups on a page. Add a game to replace the empty sentence.",
    api: {
      Band: "Pass paint and, as needed, name, fact, sign and action. A low band names its page with h1; a full band takes its poster as children. Set heading to keep the order of headings.",
      Group:
        "A heading and its content without a box. Pass name, fact and action, and none for what stands there when there is nothing.",
      Page: "Native div props. Set wide to give a table the whole width.",
    },
    types: {
      BandProps: "Native section props with paint, quiet, low and the line.",
      GroupProps: "Native section props with the heading line.",
    },
  },
] as const satisfies readonly Example[];
