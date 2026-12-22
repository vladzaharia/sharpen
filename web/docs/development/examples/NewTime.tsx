import { Button, Roll, WasNow } from "@sharpen/ui";
import { useState } from "react";

export default function NewTime() {
  const [late, setLate] = useState(0);
  const start = `9:${String(late * 5).padStart(2, "0")}`;

  return (
    <div className="stack">
      <p>
        Puck drop{" "}
        <strong>
          <WasNow
            was={late ? "9:00" : undefined}
            now={<Roll value={start} />}
          />
        </strong>
      </p>
      <div className="actions">
        <Button onClick={() => setLate((now) => Math.min(now + 1, 11))}>
          Five minutes later
        </Button>
        <Button onClick={() => setLate(0)}>On time</Button>
      </div>
    </div>
  );
}
