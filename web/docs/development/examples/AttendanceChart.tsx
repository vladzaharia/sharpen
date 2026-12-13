import { Chart, type ChartSeries, Segmented } from "@sharpen/ui";
import { useState } from "react";

const days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const views = ["Skaters", "Change", "Ice time"];
const totals: ChartSeries[] = [
  {
    kind: "bar",
    stack: "skaters",
    label: "Booked",
    values: [9, 12, 8, 14, 15, 18],
  },
  {
    kind: "bar",
    stack: "skaters",
    label: "Walk-ins",
    values: [2, 4, 0, 3, 1, 2],
  },
  { kind: "line", label: "Capacity", values: [16, 16, 16, 20, 20, 20] },
];
const change: ChartSeries[] = [
  { kind: "area", label: "Since last week", values: [-2, 5, null, 0, -3, 6] },
];
const minutes: ChartSeries[] = [
  {
    kind: "dot",
    label: "Skaters",
    values: [8, 12, 14, 22],
    size: { label: "Sessions", values: [3, 9, 6, 1] },
  },
];

export default function AttendanceChart() {
  const [view, setView] = useState("Skaters");
  const ice = view === "Ice time";
  return (
    <div className="stack">
      <Segmented
        label="View"
        hideLabel
        value={view}
        onValueChange={setView}
        options={views.map((value) => ({ value, label: value }))}
      />
      <Chart
        key={view}
        label="Attendance"
        category={ice ? "Ice time" : "Day"}
        formatLabel={ice ? (minutes) => `${minutes} min` : undefined}
        labels={ice ? [30, 45, 60, 90] : days}
        series={ice ? minutes : view === "Change" ? change : totals}
      />
    </div>
  );
}
