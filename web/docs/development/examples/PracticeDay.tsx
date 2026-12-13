import { Agenda, Calendar, localSeconds } from "@sharpen/ui";
import { useState } from "react";

const layout = {
  gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 18rem), 1fr))",
  alignItems: "start",
};

export default function PracticeDay() {
  const [day, setDay] = useState("2027-03-12");
  const start = localSeconds(day, "18:00");

  return (
    <div className="stack" style={layout}>
      <Calendar
        label="Practice day"
        value={day}
        onValueChange={setDay}
        firstDayOfWeek={1}
        unavailableDates={["2027-03-13"]}
      />
      {start !== null && (
        <Agenda
          label="Ice plan"
          items={[
            {
              id: "rush",
              content: "Odd-man rushes",
              start: start + 900,
              end: start + 2100,
            },
            { id: "warm", content: "Warmup", start, end: start + 900 },
            {
              id: "play",
              content: "Power play",
              start: start + 2100,
              end: start + 3600,
            },
          ]}
        />
      )}
    </div>
  );
}
