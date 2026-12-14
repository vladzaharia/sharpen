import type { Example } from "../catalog";

export const examples = [
  {
    id: "bench-chat",
    title: "Crew messages",
    file: "BenchChat.tsx",
    usage:
      "Reply to Ana, add a suggestion and send with Control+Enter or Command+Enter. Enter starts another line. Escape drops the quote and keeps the draft.",
    api: {
      Transcript:
        "Give this scrollable log a label and append keyed children in reading order. Pass a typing message or an empty string to reserve a line. Scrolling back pauses automatic following. Latest messages returns to the end.",
      Message:
        "Pass author, children and optional when, own, replyTo, attachments, onReply and actions. Use kind set to separator for a date or event for a system update, each with text children.",
      MessageComposer:
        "Supply label, value, onValueChange and onSend. Keep the draft until delivery succeeds. onSend receives trimmed text and the selected files. Add suggestions, a reply with quote and onCancel, or uploads with files, onFilesChange, accept and a file error. Set pending to lock edits. Use onCancel, disabled and error as needed. The ref points to the textarea.",
    },
  },
  {
    id: "shift-files",
    title: "Shift attachments",
    file: "ShiftFiles.tsx",
    also: ["Message", "MessageComposer"],
    usage:
      "Attach text files, remove one and replace the staff update. This example reads files locally and keeps only their names and sizes.",
    api: {},
    types: {
      ChatAttachment:
        "Set a unique id and file name in name. size is in bytes. Supply a trusted href for a linked file. Omit it to show a receipt without a download.",
    },
  },
  {
    id: "scout-notes",
    title: "Arrival sources",
    file: "ScoutNotes.tsx",
    also: ["Message"],
    usage:
      "Follow a numbered citation to the original note or open Sources to browse the references by title.",
    api: {
      Citation:
        "Pass a source and its one-based number in the list. The link announces both its number and title.",
      Sources:
        "Give items in citation order and an optional disclosure label. Empty lists stay hidden.",
    },
    types: {
      ChatSource:
        "Provide title, a unique href and an optional quote. Resolve links in your app before rendering them. Use a page fragment or a trusted web address.",
    },
  },
  {
    id: "task-history",
    title: "Practice draft",
    file: "TaskHistory.tsx",
    usage:
      "Open Activity, retry the arena lookup and restore the saved draft. Only tasks and tool results count towards progress.",
    api: {
      TaskActivity:
        "Pass a task label, optional agent name and public events in order. onRetry receives the failed event ID. onRestore receives the saved checkpoint ID. Set disabled while updating.",
    },
    types: {
      ActivityEvent:
        "Set id, label and an optional public detail. A task or tool can be waiting, active, done or failed. Set retryable on work that can run again. A checkpoint can be saved or restored. Send only user-visible events.",
    },
  },
  {
    id: "post-approval",
    title: "Practice changes",
    file: "PostApproval.tsx",
    usage:
      "Keep the original time for one practice and approve a different time for the other. Each proposal keeps its own answer.",
    api: {
      ApprovalCard:
        "Provide requestId, title, the proposed change as children and state. Only open requests allow a decision. onDecision receives the request ID and approval boolean. Verify the request before applying it. Use pending during submission and approved or declined after confirmation. Return to open with error to retry. Customize approveLabel and declineLabel.",
    },
  },
  {
    id: "travel-questions",
    title: "Trip questions",
    file: "TravelQuestions.tsx",
    usage:
      "Choose a ride, select any gear and add a meeting point. Back preserves answers. Leave optional questions empty to skip them.",
    api: {
      Questionnaire:
        "Supply label, questions, an optional finish label and onComplete. The callback receives FormData keyed by question ID. Read multiple answers with getAll. Set busy to lock submissions.",
    },
    types: {
      Question:
        "Give each question a unique id, short step label and prompt. Add options for single or multiple choice. Use text for a written answer and maxLength for a limit. Set required to prevent skipping.",
    },
  },
  {
    id: "voice-draft",
    title: "Dictation sample",
    file: "VoiceDraft.tsx",
    usage:
      "Choose a sample and model, allow one take, then insert the text or press Escape to cancel. Silence exercises recovery. The example uses no microphone.",
    api: {
      SpeechInput:
        "Supply label, models and devices as id and name pairs. State the audio destination in consent. Only a confirmed start calls onStart. Return a take with a finish function that yields text. onResult receives a nonempty transcript. Disable with disabled. Customize startLabel, finishLabel and activeLabel.",
    },
    types: {
      SpeechRequest:
        "Read model and device IDs. Connect signal to capture cleanup. Cancellation, completion, disabling, a change of consent or equipment and unmount all abort the request. Keep device discovery and permission prompts in the host.",
    },
  },
] as const satisfies readonly Example[];
