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

export type RunDetail = { waiting?: true; partial?: true };

/** What a job in this state still has to say, for a query on hone_jobs j. */
export const runDetailSql = `(j.state='running' AND json_type(j.request,'$.waiting') IS NOT NULL) waiting,
  (j.state='complete' AND json_type(j.coverage,'$.offered') IS NOT NULL) partial`;
export const runDetail = (row: {
  waiting: number;
  partial: number;
}): RunDetail => ({
  ...(row.waiting && { waiting: true as const }),
  ...(row.partial && { partial: true as const }),
});

export function outcome(
  state: RunStatus,
  { waiting, partial }: RunDetail = {},
) {
  if (state === "running" && waiting) return "Waiting";
  if (state === "complete" && partial) return "Partly reviewed";
  return labels[state];
}
