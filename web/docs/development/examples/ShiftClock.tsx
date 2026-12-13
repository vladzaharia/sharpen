import { Button, RelativeTime, Timer } from "@sharpen/ui";
import { useState } from "react";

const seconds = () => Math.floor(Date.now() / 1000);

export default function ShiftClock() {
  const [started, setStarted] = useState<number>();
  const [paused, setPaused] = useState<number>();

  return (
    <div className="stack">
      <div className="actions">
        <Button
          variant="primary"
          onClick={() => {
            setStarted(started === undefined ? seconds() : undefined);
            setPaused(undefined);
          }}
        >
          {started === undefined ? "Start 45 seconds" : "Reset"}
        </Button>
        {started !== undefined && (
          <Button
            onClick={() =>
              setPaused(paused === undefined ? seconds() : undefined)
            }
          >
            {paused === undefined ? "Pause display" : "Resume display"}
          </Button>
        )}
      </div>
      {started !== undefined && (
        <div className="spread">
          <Timer label="Time left" until={started + 45} now={paused} />
          <span>
            Started <RelativeTime at={started} now={paused} />
          </span>
        </div>
      )}
    </div>
  );
}
