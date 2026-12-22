import { JerseyDisc, Keypad } from "@sharpen/ui";
import { useState } from "react";

export default function JerseyNumber() {
  const [number, setNumber] = useState("");
  return (
    <div className="stack">
      <JerseyDisc number={number} size={92} />
      <Keypad
        label="Jersey number"
        length={2}
        value={number}
        onChange={setNumber}
      />
    </div>
  );
}
