import type { Previews } from "../catalog";
import BenchChat from "../examples/BenchChat";
import PostApproval from "../examples/PostApproval";
import ScoutNotes from "../examples/ScoutNotes";
import ShiftFiles from "../examples/ShiftFiles";
import TaskHistory from "../examples/TaskHistory";
import TravelQuestions from "../examples/TravelQuestions";
import VoiceDraft from "../examples/VoiceDraft";
import type { examples } from "./conversation";
export const previews = {
  "BenchChat.tsx": BenchChat,
  "ShiftFiles.tsx": ShiftFiles,
  "ScoutNotes.tsx": ScoutNotes,
  "TaskHistory.tsx": TaskHistory,
  "PostApproval.tsx": PostApproval,
  "TravelQuestions.tsx": TravelQuestions,
  "VoiceDraft.tsx": VoiceDraft,
} satisfies Previews<typeof examples>;
