import { Facts, PlanBar, Steps, ToScale } from "@sharpen/ui";
import { useState } from "react";

const parts = [
  { time: "8:15", minutes: 8, name: "Warm up", state: "done" as const },
  { time: "8:23", minutes: 8, name: "Breakouts", state: "now" as const },
  { time: "8:31", minutes: 3, name: "Water" },
];

export default function NightPlan() {
  const [step, setStep] = useState(1);
  return (
    <>
      <Facts
        items={[{ text: "Rink 2" }, { text: "Dark jerseys", tone: "warning" }]}
      />
      <PlanBar label="Practice plan" parts={parts} />
      <ToScale label="Practice times" parts={parts} />
      <Steps
        label="Breakout"
        items={["Start wide.", "Arc outside the line.", "Stop with the puck."]}
        current={step}
        onPick={setStep}
      />
    </>
  );
}
