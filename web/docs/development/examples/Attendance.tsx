import { Button, Inline, useChangeMotion } from "@sharpen/ui";
import { useState } from "react";

export default function Attendance() {
  const [count, setCount] = useState(1);
  const tally = useChangeMotion<HTMLElement>(count, "count");

  return (
    <Inline align="center" justify="space-between">
      <strong ref={tally} role="status">
        {count} {count === 1 ? "skater" : "skaters"}
      </strong>
      <div className="actions">
        <Button onClick={() => setCount((n) => n + 1)}>Add skater</Button>
        <Button
          aria-disabled={!count}
          onClick={count ? () => setCount(count - 1) : undefined}
        >
          Remove skater
        </Button>
      </div>
    </Inline>
  );
}
