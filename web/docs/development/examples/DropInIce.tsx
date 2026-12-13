import {
  Meter,
  Stack,
  StatusIndicator,
  Tracker,
  type TrackerItem,
} from "@sharpen/ui";
import { useState } from "react";

const limit = 16;
const slots = [
  { label: "8 AM", skaters: 14, goalies: 1 },
  { label: "10 AM", skaters: 16, goalies: 2 },
  { label: "Noon", skaters: 10, goalies: 0 },
  { label: "2 PM", skaters: 12, goalies: 2 },
];
const times: TrackerItem[] = slots.map(({ label, skaters }) => ({
  value: label,
  label,
  status: skaters === limit ? "Full" : `${limit - skaters} left`,
  tone: skaters === limit ? "warning" : "neutral",
}));

export default function DropInIce() {
  const [time, select] = useState("Noon");
  const slot = slots.find((item) => item.label === time);
  if (!slot) return null;
  return (
    <Stack>
      <Tracker
        label="Saturday"
        items={times}
        value={time}
        onValueChange={select}
      />
      <Meter
        label="Skaters"
        value={slot.skaters}
        max={limit}
        tone={slot.skaters === limit ? "warning" : undefined}
      />
      <StatusIndicator announce tone={slot.goalies ? "neutral" : "warning"}>
        {slot.goalies
          ? `${slot.goalies} ${slot.goalies === 1 ? "goalie" : "goalies"}`
          : "Goalie needed"}
      </StatusIndicator>
    </Stack>
  );
}
