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
    usage:
      "Group related figures in a Grid. Put the change and the daily line next to their total.",
    api: {
      Metric:
        "Pass label and value. Add a Trend or Sparkline as children. The value updates in place and the whole metric fits inside a link.",
      Trend:
        "Set change to a signed difference and comparison to its reference period. Use formatValue for units.",
      Sparkline:
        "Supply label and ordered values. Nulls break the line. The accessible name includes every sample.",
      Gauge:
        "Pass label, value and max. Set min if the range starts above or below zero. Choose ring or arc as variant. The exact reading stays visible even beyond the bounds.",
    },
  },
  {
    id: "drill-chart",
    title: "Drill scores",
    file: "DrillChart.tsx",
    usage:
      "Compare drills measured on the same scale. The numbers on the axes match the table.",
    api: {
      RadarChart:
        "Set label, labels and series of named values. Supply min and max to extend the scale. Gaps stay open. Use three to twelve axes and up to four series. Other sizes show the values as a table.",
    },
  },
  {
    id: "session-calendar",
    title: "Daily sessions",
    file: "SessionCalendar.tsx",
    usage:
      "Change the first weekday without moving a count to a different date.",
    api: {
      HeatCalendar:
        "Supply label, a local start date in YYYY-MM-DD format and values in day order. Null means unrecorded. Set firstDayOfWeek to 0 for Sunday or 1 for Monday. Use locale for date labels.",
    },
  },
] as const satisfies readonly Example[];
