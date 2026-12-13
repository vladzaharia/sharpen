import { ScheduleStrip, type ScheduleTask, Switch } from "@sharpen/ui";
import { useState } from "react";

const tasks: ScheduleTask[] = [
  { id: "close", label: "Ria", start: 4, end: 4 },
  { id: "away", label: "Mo", start: 2, end: 3 },
  { id: "home", label: "Lee", start: 1, end: 2 },
];

export default function GameSchedule() {
  const [extra, extend] = useState(false);
  const slots = ["First", "Second", "Third"];
  if (extra) slots.push("Overtime");

  return (
    <div className="stack">
      <Switch label="Overtime" checked={extra} onCheckedChange={extend} />
      <ScheduleStrip label="Penalty box shifts" slots={slots} tasks={tasks} />
    </div>
  );
}
