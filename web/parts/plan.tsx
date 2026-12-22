import { PlanBar, ToScale } from "../../packages/ui/src";
import type { States } from "./main";

const parts = [
  { time: "8:15", minutes: 8, name: "Warm up", state: "done" as const },
  {
    time: "8:23",
    minutes: 8,
    name: "Alexandra Konstantinopoulos-Vanderberg of the Thursday Night Senators",
    state: "now" as const,
  },
  { time: "8:31", minutes: 1, name: "Water" },
  { time: "8:32", minutes: 6, name: "Free", state: "free" as const },
];

export const states: States = {
  Bar: () => <PlanBar label="19 of 25 minutes planned" parts={parts} />,
  Scale: () => <ToScale label="Practice" parts={parts} />,
};
