import type { Previews } from "../catalog";
import AttendanceChart from "../examples/AttendanceChart";
import HollowShare from "../examples/HollowShare";
import SessionMetrics from "../examples/SessionMetrics";
import type { examples } from "./charts";

export const previews = {
  "AttendanceChart.tsx": AttendanceChart,
  "HollowShare.tsx": HollowShare,
  "SessionMetrics.tsx": SessionMetrics,
} satisfies Previews<typeof examples>;
