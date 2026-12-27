import type { Example } from "../catalog";

export const examples = [
  {
    id: "attendance-chart",
    title: "Session attendance",
    file: "AttendanceChart.tsx",
    usage:
      "Compare stacked bars with the capacity line, see the change by day or compare ice time and attendance. Tap a point, use the arrow keys or open the data table.",
    api: {
      Chart:
        "Pass label, labels and series in matching order. Increasing numeric labels use a continuous scale. Set category for the table, formatLabel for the readout, formatValue for units and summary for a caption. Pair index with onIndexChange to control the one-based readout. Above four series the table replaces the plot.",
    },
    types: {
      ChartSeries:
        "Give each series a distinct label and values. Use null for gaps. Choose line, area, bar or dot as kind. Bars with the same stack share a column. For bubbles, give size its own label and values.",
    },
  },
  {
    id: "hollow-share",
    title: "Sharpenings by hollow",
    file: "HollowShare.tsx",
    usage: "Choose a session and compare the distribution of completed work.",
    api: {
      Breakdown:
        "Supply label and items. Set variant to bar, donut, pie or list. Signed values, zero totals and more than four items use separate bars. Supply empty for an empty list and formatValue for units.",
    },
    types: {
      BreakdownItem:
        "Provide a label and a numeric value or null. Add a unique key when labels repeat.",
    },
  },
  {
    id: "session-metrics",
    title: "Weekly totals",
    file: "SessionMetrics.tsx",
    usage: "Switch between the week and today. The figure keeps its label.",
    api: {
      Metric:
        "Pass label and value. The value updates in place and the whole metric fits inside a link. With a null value, missing gives the words shown in its place.",
    },
  },
] as const satisfies readonly Example[];
