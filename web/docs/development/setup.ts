import type { Example } from "./catalog";

export const examples = [
  {
    id: "setup",
    title: "Setup",
    file: "main.tsx",
    usage:
      "Save the archive beside package.json. Add this dependency alongside React 19 and React DOM 19.",
    api: {
      ComponentProvider:
        "Set data-sharpen-ui on the html element and give the app container the id root. Keep main.tsx beside GameReply.tsx. Load the stylesheet once with its relative font paths. Use one React root and one ComponentProvider per page. Use createPortal from react-dom for other mount points.",
    },
  },
] as const satisfies readonly Example[];

export const previews = { "main.tsx": null };
