import type { Example } from "../catalog";

export const examples = [
  {
    id: "team-photo",
    title: "Team photo",
    file: "TeamPhoto.tsx",
    usage:
      "Choose a local photo, then replace or clear it. Only the file name, size and thumbnail appear.",
    api: {
      FileInput:
        "Use label, name, accept and optional required or capture. Set drop for a keyboard-accessible drop zone. Multiple selections append. maxFiles limits the count, maxBytes applies per file and validate returns a message or null. Check file contents again at the destination. Enable preview for JPG, PNG and WebP up to 4 MB. Supply files with onFilesChange to control the selection. A child function receives the files plus remove and replace actions. Native form submission and reset use the same selection.",
    },
  },
  {
    id: "practice-order",
    title: "Practice order",
    file: "PracticeOrder.tsx",
    usage:
      "Drag a drill into place or use the arrow buttons. Escape cancels a drag.",
    api: {
      SortableList:
        "Pass label, items and onChange. The callback receives the reordered array with each original item intact. The controls keep focus as the order changes. Set disabled to lock the order.",
    },
    types: { SortItem: "Use a stable, unique id and a label for each item." },
  },
] as const satisfies readonly Example[];
