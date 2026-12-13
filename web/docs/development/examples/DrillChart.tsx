import { RadarChart, Switch } from "@sharpen/ui";
import { useState } from "react";

const drills = ["Passing", "Skating", "Shooting", "Puck control", "Defense"];
const home = { label: "Home", values: [8, 10, 4, 7, 5] };
const away = { label: "Away", values: [9, 6, 8, 4, 6] };

export default function DrillChart() {
  const [compare, setCompare] = useState(true);
  return (
    <div className="stack">
      <Switch
        label="Compare away"
        checked={compare}
        onCheckedChange={setCompare}
      />
      <RadarChart
        label="Drill scores"
        labels={drills}
        category="Drill"
        series={compare ? [home, away] : [home]}
        max={10}
      />
    </div>
  );
}
