import { Cost, Ruler } from "@sharpen/ui";
import { useState } from "react";

export default function LeaveBefore() {
  const [minutes, setMinutes] = useState(30);
  const [saved, setSaved] = useState(30);
  return (
    <>
      <Ruler
        label="Leave before"
        min={0}
        max={60}
        step={5}
        unit="min"
        value={minutes}
        onSeek={setMinutes}
        onCommit={setSaved}
      />
      <p role="status">Saved {saved} min</p>
      <Cost price="6" left="13 left" />
    </>
  );
}
