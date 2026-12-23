import { useState } from "react";
import { Keypad } from "../../packages/ui/src";
import type { States } from "./main";
import { OnPaints } from "./shared/paints";

function Sweater({ first = "" }: { first?: string }) {
  const [number, setNumber] = useState(first);
  return (
    <>
      <output>{number || "Number?"}</output>
      <Keypad
        label="Number on the sweater"
        length={2}
        value={number}
        onChange={setNumber}
      />
    </>
  );
}
export const states: States = {
  Empty: () => <Sweater />,
  "On every paint": () => (
    <OnPaints>
      <Sweater first="55" />
    </OnPaints>
  ),
};
