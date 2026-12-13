import { Gauge, Grid, Metric, Sparkline, Switch, Trend } from "@sharpen/ui";
import { useState } from "react";

const pairs = [8, 14, 10, 0, 11, 15, 18];
const total = pairs.reduce((sum, n) => sum + n, 0);

export default function SessionMetrics() {
  const [compact, setCompact] = useState(true);
  return (
    <div className="stack">
      <Switch
        label="Half circle"
        checked={compact}
        onCheckedChange={setCompact}
      />
      <Grid columns={2} min="10rem" align="center">
        <Metric label="Pairs this week" value={total}>
          <Trend change={total - 70} comparison="vs last week" />
          <Sparkline label="Pairs per day" values={pairs} />
        </Metric>
        <Gauge
          label="Cycles left"
          value={23}
          max={40}
          variant={compact ? "arc" : "ring"}
        />
      </Grid>
    </div>
  );
}
