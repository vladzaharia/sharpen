import { useState } from "react";
import { Button, Metric } from "../../packages/ui/src";
import type { States } from "./main";

function Counted() {
  const [value, setValue] = useState(76);
  return (
    <>
      <Metric label="Pairs this week" value={value} />
      <Button onClick={() => setValue((was) => was + 29)}>Count</Button>
    </>
  );
}

export const states: States = {
  Counts: () => <Counted />,
  Missing: () => <Metric label="Today" value={null} />,
  "Missing, in words": () => (
    <Metric label="Today" value={null} missing="Not enough seen" />
  ),
};
