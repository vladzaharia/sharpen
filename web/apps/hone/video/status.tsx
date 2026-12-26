import type { ReactNode } from "react";
import { Badge, InFlight } from "../../../../packages/ui/src";
import { features } from "../../../../src/credits/catalog";
import type { VideoJob } from "../../../../src/team/coaching/video-api";
import {
  type RunDetail,
  outcome as resultLabel,
} from "../../../../src/team/coaching/video-status";

export const levels = {
  own: "Team film",
  medium: features.basic.name,
  deep: features.deep.name,
  quick: features.quick.name,
};
export function outcome(
  { state, waiting, partial }: RunDetail & Pick<VideoJob, "state">,
  mark?: ReactNode,
) {
  const label = resultLabel(state, { waiting, partial });
  switch (state) {
    case "reserved":
      return <InFlight>{label}</InFlight>;
    case "running":
      return mark && !waiting ? (
        <span className="hv-running">
          {mark}
          {label}
        </span>
      ) : (
        <InFlight>{label}</InFlight>
      );
    case "complete":
      return <Badge tone={partial ? "neutral" : "success"}>{label}</Badge>;
    case "failed":
      return <Badge tone="error">{label}</Badge>;
    case "uncertain":
      return <Badge tone="warning">{label}</Badge>;
    case "cancelled":
    case "withdrawn":
      return <Badge>{label}</Badge>;
  }
}
