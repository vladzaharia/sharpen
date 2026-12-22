import type { Example } from "../catalog";

export const examples = [
  {
    id: "rink-directory",
    title: "Locker assignments",
    file: "RinkDirectory.tsx",
    usage:
      "Follow the row to the locker assignment or open the entrance separately. The two controls have independent focus targets.",
    api: {
      ActionLink:
        "Set href and native anchor props. Use the default inline style in prose or a Button variant such as primary or quiet for a larger destination.",
    },
  },
  {
    id: "line-export",
    title: "Share a line",
    file: "LineExport.tsx",
    usage: "Choose a jersey color and copy its line.",
    api: {
      CopyButton:
        "Set text, an optional button label as children and onCopied for a successful write. If clipboard permission fails, a read-only field offers manual copying.",
    },
  },
] as const satisfies readonly Example[];
