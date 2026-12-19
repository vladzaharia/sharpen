import type { ReactNode } from "react";
import { Badge, InFlight } from "../../../../packages/ui/src";
import type { VideoJob } from "../../../../src/team/coaching/video-api";

export const levels = {
  own: "Team film",
  medium: "Medium scouting",
  deep: "Deep scouting",
  quick: "Quick scouting",
};
export function outcome(state: VideoJob["state"], mark?: ReactNode) {
  switch (state) {
    case "reserved":
      return <InFlight>Starting</InFlight>;
    case "running":
      return mark ? (
        <span className="hv-running">
          {mark}
          Analyzing
        </span>
      ) : (
        <InFlight>Analyzing</InFlight>
      );
    case "complete":
      return <Badge tone="success">Reviewed</Badge>;
    case "failed":
      return <Badge tone="error">Failed</Badge>;
    case "uncertain":
      return <Badge tone="warning">Needs review</Badge>;
    case "cancelled":
      return <Badge>Cancelled</Badge>;
    case "withdrawn":
      return <Badge>Withdrawn</Badge>;
  }
}
