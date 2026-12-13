import { HeatCalendar, Switch } from "@sharpen/ui";
import { useState } from "react";

const skates = [1, 0, 3, null, 8, 4, 2, 3, 2, 1, 0, 4, 9, 5];

export default function SessionCalendar() {
  const [monday, setMonday] = useState(true);
  return (
    <div className="stack">
      <Switch
        label="Start on Monday"
        checked={monday}
        onCheckedChange={setMonday}
      />
      <HeatCalendar
        label="Sessions by day"
        start="2027-03-08"
        values={skates}
        firstDayOfWeek={monday ? 1 : 0}
      />
    </div>
  );
}
