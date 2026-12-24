import { useState } from "react";
import { Steps } from "../../packages/ui/src";
import type { States } from "./main";

function Picked() {
  const [current, setCurrent] = useState(1);
  return (
    <Steps
      label="Breakout"
      current={current}
      onPick={setCurrent}
      items={[
        "Start wide. Germaine holds the puck inside.",
        "Arc outside the line.",
        "Stop with the puck.",
      ]}
    />
  );
}

export const states: States = {
  Pressed: () => <Picked />,
  Read: () => (
    <Steps
      label="Way in"
      current={0}
      items={[
        "Use the north door.",
        "Turn left past the snack bar and follow the long hall to locker room 3.",
      ]}
    />
  ),
};
