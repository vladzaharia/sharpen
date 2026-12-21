import type { RunStatus } from "./video-api";

const labels: Record<RunStatus, string> = {
  reserved: "Starting",
  running: "Analyzing",
  complete: "Reviewed",
  failed: "Failed",
  uncertain: "Needs review",
  cancelled: "Cancelled",
  withdrawn: "Withdrawn",
};

export function outcome(state: RunStatus) {
  return labels[state];
}
