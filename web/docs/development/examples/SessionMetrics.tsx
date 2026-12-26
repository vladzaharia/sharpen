import { Metric, Switch } from "@sharpen/ui";
import { useState } from "react";

const pairs = [8, 14, 10, 0, 11, 15, 18];
const total = pairs.reduce((sum, n) => sum + n, 0);

export default function SessionMetrics() {
  const [week, setWeek] = useState(true);
  return (
    <div className="stack">
      <Switch label="This week" checked={week} onCheckedChange={setWeek} />
      <Metric
        label={week ? "Pairs this week" : "Pairs today"}
        value={week ? total : (pairs.at(-1) ?? 0)}
      />
      <Metric
        label="Rest between shifts"
        value={null}
        missing="Not enough seen"
      />
    </div>
  );
}
