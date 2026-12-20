import { Pause, Play, Repeat } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { Button, Progress, SegmentTime } from "../../../../packages/ui/src";
import { cueTime } from "../../../../src/training/resources";
import { stopPlayback } from "../lesson";
export function Countdown({
  total,
  children,
  paused,
  label,
}: {
  total: number;
  children?: ReactNode;
  paused: boolean;
  label: string;
}) {
  const length = total * 1000;
  const [left, setLeft] = useState(length);
  const [end, setEnd] = useState<number>();
  const [round, setRound] = useState(1);
  const running = end !== undefined;
  const seconds = Math.ceil(left / 1000);
  useEffect(() => {
    if (end === undefined) return;
    const refresh = () => {
      const remaining = Math.max(0, end - Date.now());
      setLeft(remaining);
      if (!remaining || paused) setEnd(undefined);
    };
    refresh();
    const timer = window.setInterval(refresh, 250);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [end, paused]);

  function toggle() {
    stopPlayback();
    if (end !== undefined) {
      setLeft(Math.max(0, end - Date.now()));
      setEnd(undefined);
    } else {
      if (!left) setRound(round + 1);
      setLeft(left || length);
      setEnd(Date.now() + (left || length));
    }
  }
  const Icon = running ? Pause : left ? Play : Repeat;
  return (
    <>
      <Progress label={label} max={total} value={total - seconds} />
      <div className="hp-timer">
        <div role="timer" aria-label="Time left">
          <SegmentTime time={cueTime(seconds)} />
        </div>
        {children}
      </div>
      <div className="hp-clock-actions">
        <Button variant="primary" disabled={paused} onClick={toggle}>
          <Icon size={20} aria-hidden />
          {running ? "Pause timer" : left ? "Start timer" : "Repeat timer"}
        </Button>
        <span role="status">
          {!left
            ? "Time’s up"
            : !running && left < length
              ? "Paused"
              : `Round ${round}`}
        </span>
      </div>
    </>
  );
}
