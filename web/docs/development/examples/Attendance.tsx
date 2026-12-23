import {
  Button,
  DescriptionList,
  KeyValue,
  useChangeMotion,
} from "@sharpen/ui";
import { useState } from "react";

export default function Attendance() {
  const [count, setCount] = useState(1);
  const tally = useChangeMotion<HTMLElement>(count, "count");

  return (
    <div className="stack">
      <DescriptionList>
        <KeyValue label="Skaters">
          <strong ref={tally} role="status">
            {count}
          </strong>
        </KeyValue>
      </DescriptionList>
      <div className="actions">
        <Button onClick={() => setCount((n) => n + 1)}>Add skater</Button>
        <Button
          aria-disabled={!count}
          onClick={count ? () => setCount(count - 1) : undefined}
        >
          Remove skater
        </Button>
      </div>
    </div>
  );
}
