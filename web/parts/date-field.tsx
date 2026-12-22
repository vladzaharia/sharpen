import { useState } from "react";
import { DateField, DateTimeField } from "../../packages/ui/src";
import type { States } from "./main";

function Day() {
  const [value, setValue] = useState("2026-12-24");
  return <DateField label="Day" value={value} onValueChange={setValue} />;
}

function Time() {
  const [value, setValue] = useState("19:30");
  return (
    <DateField
      type="time"
      label="Time"
      value={value}
      onValueChange={setValue}
    />
  );
}

function Both() {
  const [value, setValue] = useState({ date: "2027-03-14", time: "02:30" });
  return (
    <DateTimeField
      label="Posts at"
      value={value}
      onValueChange={setValue}
      timeZone="America/Los_Angeles"
      error="That time does not exist on this day."
    />
  );
}

export const states: States = {
  Date: Day,
  Time,
  "Date and time, refused": Both,
};
