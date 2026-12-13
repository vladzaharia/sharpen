import type { Previews } from "../catalog";
import AttendanceChart from "../examples/AttendanceChart";
import DrillChart from "../examples/DrillChart";
import HollowShare from "../examples/HollowShare";
import SessionCalendar from "../examples/SessionCalendar";
import SessionMetrics from "../examples/SessionMetrics";
import type { examples } from "./charts";

export const previews = {
  "AttendanceChart.tsx": AttendanceChart,
  "HollowShare.tsx": HollowShare,
  "SessionMetrics.tsx": SessionMetrics,
  "DrillChart.tsx": DrillChart,
  "SessionCalendar.tsx": SessionCalendar,
} satisfies Previews<typeof examples>;
