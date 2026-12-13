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
    id: "roster-batch",
    title: "Roster files",
    file: "RosterBatch.tsx",
    usage:
      "Drop or choose local CSV files up to 2 MB each. Start each file with name,number. The example reads files on this device. In an upload, pass the bytes sent by your transport instead.",
    api: {
      UploadList:
        "Pass a label and items. Match one item to each selected file. Set preview for small raster images. Supply onRemove, onCancel, onReplace and onRetry to offer those actions. The caller owns the transfer, progress, cancellation and any retry.",
    },
    types: {
      UploadItem:
        "Pair file with a staged, pending, failed or complete state. Pending accepts loaded bytes and a progress label. Omit loaded for unknown progress. Provide an error on failure. Set replace when the file needs a correction. Add an optional result on completion.",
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
  {
    id: "bag-initials",
    title: "Bag tag",
    file: "BagInitials.tsx",
    usage:
      "Draw or type sample initials. Undo the last stroke, clear the current mark or download it.",
    api: {
      SignaturePad:
        "Set a label and an optional form name. Use onValueChange for the active mark. Touch, pen and mouse strokes scale with the canvas. The typed alternative uses a text field. Switching methods preserves drafts. Reset the form to clear both. The actions slot sits beside Clear.",
    },
    types: {
      SignatureValue:
        "A drawing carries a PNG data URL in png. A typed mark carries text. The change callback receives null when the active mark is empty.",
    },
  },
] as const satisfies readonly Example[];
