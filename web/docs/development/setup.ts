import type { Example } from "./catalog";

export const examples = [
  {
    id: "setup",
    title: "Setup",
    file: "main.tsx",
    usage:
      "Start a Vite app with the ZIP, or save the .tgz beside package.json and add this entry alongside React 19 and React DOM 19.",
    api: {
      ComponentProvider:
        "Set data-sharpen-ui on the html element and give the app container the id root. Keep main.tsx beside GameReply.tsx. Load the stylesheet once with its relative font paths. Use one React root and one ComponentProvider per page. Use createPortal from react-dom for other mount points. onFeel hears tick, light, success, time or failure for a phone that can vibrate. onLayer hears every layer that opens, with a function that closes it, and returns what to call when it has closed.",
    },
  },
] as const satisfies readonly Example[];
