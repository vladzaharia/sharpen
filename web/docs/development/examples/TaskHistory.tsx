import { type ActivityEvent, Announcement, TaskActivity } from "@sharpen/ui";
import { useState } from "react";

export default function TaskHistory() {
  const [found, find] = useState(false);
  const [restored, restore] = useState(false);
  const events: ActivityEvent[] = [
    { kind: "task", id: "read", label: "Read team calendar", state: "done" },
    {
      kind: "checkpoint",
      id: "thu",
      label: "Thursday draft",
      state: restored ? "restored" : "saved",
    },
    {
      kind: "tool",
      id: "ice",
      label: "Arena lookup",
      state: found ? "done" : "failed",
      retryable: true,
      detail: found ? "Friday at 8 pm." : "No ice times returned.",
    },
  ];
  return (
    <div className="stack">
      <TaskActivity
        label="Practice search"
        agent="Schedule assistant"
        events={events}
        onRetry={(id) => {
          if (id === "ice") find(true);
        }}
        onRestore={(id) => {
          if (id === "thu") {
            restore(true);
            find(false);
          }
        }}
      />
      <Announcement>
        {found
          ? "Friday added to draft."
          : restored
            ? "Thursday draft restored."
            : null}
      </Announcement>
    </div>
  );
}
