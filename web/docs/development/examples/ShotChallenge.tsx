import { Button, Progress } from "@sharpen/ui";
import { useState } from "react";

const rounds = ["Forehand", "Backhand", "One-timer"];
const perRound = 3;
const total = rounds.length * perRound;

export default function ShotChallenge() {
  const [shots, setShots] = useState(4);
  const done = Math.floor(shots / perRound);
  const score = `${shots} of ${total}`;
  return (
    <div className="stack">
      <Progress
        label="Rounds"
        value={done}
        max={rounds.length}
        valueText={`${done} of ${rounds.length}`}
        shape="ring"
      />
      <Progress label="Shots" value={shots} max={total} valueText={score} />
      <div className="actions">
        <Button
          variant="primary"
          aria-disabled={shots === total}
          onClick={shots < total ? () => setShots(shots + 1) : undefined}
        >
          Log shot
        </Button>
        <Button
          aria-disabled={!shots}
          onClick={shots ? () => setShots(shots - 1) : undefined}
        >
          Undo
        </Button>
      </div>
      <span className="sr-only" role="status">
        {score} shots
      </span>
    </div>
  );
}
