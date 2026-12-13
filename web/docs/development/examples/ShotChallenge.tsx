import {
  Button,
  Grid,
  Inline,
  Progress,
  type ProgressStep,
  ProgressSteps,
  Stack,
} from "@sharpen/ui";
import { useState } from "react";

const rounds = ["Forehand", "Backhand", "One-timer"];
const perRound = 3;
const total = rounds.length * perRound;

export default function ShotChallenge() {
  const [shots, setShots] = useState(4);
  const done = Math.floor(shots / perRound);
  const steps: ProgressStep[] = rounds.map((label, index) => ({
    label,
    state: index < done ? "complete" : index === done ? "active" : "waiting",
  }));
  const score = `${shots} of ${total}`;
  return (
    <Stack>
      <Grid columns={2} min="12rem" align="center">
        <Progress
          label="Rounds"
          value={done}
          max={rounds.length}
          valueText={`${done} of ${rounds.length}`}
          shape="ring"
        />
        <Progress label="Shots" value={shots} max={total} valueText={score} />
      </Grid>
      <ProgressSteps label="Shot types" steps={steps} />
      <Inline>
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
      </Inline>
      <span className="sr-only" role="status">
        {score} shots
      </span>
    </Stack>
  );
}
