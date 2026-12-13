import type { Example } from "../catalog";

export const examples = [
  {
    id: "lineup-message",
    title: "Markdown editor",
    file: "LineupMessage.tsx",
    usage:
      "Select a word and press Command or Control with B or I. Type :go and use arrows and Enter to insert an emoji. Escape dismisses suggestions.",
    api: {
      MarkdownEditor:
        "Pass label, value and onValueChange. Supply emojis for completion and a picker. Set name to submit the source, error for validation or disabled to lock edits. Set defaultView or control view with onViewChange.",
    },
    types: {
      MarkdownView:
        "Use write, preview or split. Split stacks the panes on a narrow screen.",
    },
  },
  {
    id: "bench-reaction",
    title: "Preview and reactions",
    file: "BenchReaction.tsx",
    usage:
      "Render a message with the same emoji names as the editor. Pick a reaction or toggle your own off.",
    api: {
      Markdown:
        "Pass text as children. Use # to ### headings, quotes, flat lists, triple backtick fences and single-line **bold**, _italic_, ~~strike~~ or backtick code. Formatting does not nest. HTML and addresses stay text. Set empty for blank input.",
      EmojiPicker:
        "Pass emojis and onSelect. Search by label, name or keyword. Use returnFocus to focus a field after selection. Cancelling returns to the trigger.",
      ReactionButton:
        "Pass emoji, count, pressed and onPressedChange. Keep the last confirmed state while pending. Set disabled to lock changes.",
    },
    types: {
      EditorEmoji:
        "Supply a unique name of 1 to 32 ASCII letters, digits, underscores, pluses or hyphens. Add a label, symbol and optional keywords. Disabled entries remain readable.",
    },
  },
  {
    id: "compare-roster",
    title: "Line changes",
    file: "CompareRoster.tsx",
    usage: "Edit the list, isolate changes or restore the original numbers.",
    api: {
      TextDiff:
        "Pass label, before and after. Line numbers refer to the old and new text. Set defaultChangesOnly to hide unchanged lines. Large edits replace the changed block as a whole.",
    },
  },
  {
    id: "game-payload",
    title: "JSON tree",
    file: "GamePayload.tsx",
    usage:
      "Open the score array or edit the source. Copy keeps the exact input, including invalid drafts.",
    api: {
      JsonTree:
        "Pass label and a JSON string as source. Set defaultDepth for initially expanded branches. Show the source for unsafe integers, non-finite numbers or inputs beyond 600 values or 24 levels.",
    },
  },
  {
    id: "roster-checks",
    title: "Test results and logs",
    file: "RosterChecks.tsx",
    usage:
      "Open the failed check and its trace. Search the log for a number and copy the matching output.",
    api: {
      TestResults:
        "Pass label and results. Each result with details opens independently. Filter to failures without changing the total.",
      StackTrace:
        "Pass label and frames in call order. Frames with source expand to a code block.",
      LogView:
        "Pass label and entries. Search includes times and levels. Output is read-only and uses CodeBlock.",
    },
    types: {
      TestResult:
        "Supply id, name and a passed, failed or skipped outcome. Add duration text or details.",
      TraceFrame:
        "Give each call an id, name, file and one-based line. Include column and source when available.",
      LogEntry:
        "Supply text and optional time and level. Levels are info, warning and error.",
    },
  },
] as const satisfies readonly Example[];
