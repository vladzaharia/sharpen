import { Chart } from "../../packages/ui/src";
import type { States } from "./main";

export const states: States = {
  Weeks: () => (
    <Chart
      label="Attendance"
      labels={["Sep", "Oct", "Nov", "Dec"]}
      series={[
        { label: "In", kind: "bar", values: [9, 11, 8, 12] },
        { label: "Capacity", kind: "line", values: [12, 12, 12, 12] },
      ]}
    />
  ),
};
