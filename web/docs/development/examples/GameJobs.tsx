import {
  Badge,
  Block,
  Button,
  Fill,
  type Leaving,
  Poster,
  Stack,
} from "@sharpen/ui";
import { useState } from "react";

const jobs = [
  { id: "ice", job: "Ice time", fact: "8:45 PM", paint: "accent" },
  { id: "pucks", job: "Bring pucks", fact: "Friday", paint: "snow" },
  { id: "fee", job: "Pay the ref", fact: "$15", paint: "trouble" },
] as const;

export default function GameJobs({
  heading = "h3",
}: {
  heading?: "h2" | "h3";
}) {
  const [left, setLeft] = useState<readonly string[]>(jobs.map(({ id }) => id));
  const [open, setOpen] = useState<string | null>("ice");
  const [leaving, setLeaving] = useState<Leaving>("done");
  const leave = (id: string, how: Leaving) => {
    setLeaving(how);
    setLeft(left.filter((other) => other !== id));
  };

  return (
    <Stack label="Game jobs" open={open} onOpen={setOpen} leaving={leaving}>
      {jobs
        .filter(({ id }) => left.includes(id))
        .map(({ id, job, fact, paint }) => (
          <Block
            key={id}
            id={id}
            paint={paint}
            shut={{ name: job, fact }}
            opened={{ name: "Owls at Northshore", fact: job }}
            heading={heading}
          >
            <Poster lines={[fact]} />
            <p>
              <Badge>Rink 2</Badge>
            </p>
            <Fill ratio={2} small>
              <svg viewBox="0 0 200 100" role="img" aria-label="Half the ice">
                <path
                  d="M200 2H40a38 38 0 0 0-38 38v20a38 38 0 0 0 38 38h160M30 5v90M150 2v96"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                />
              </svg>
            </Fill>
            <div className="actions">
              <Button onClick={() => leave(id, "done")}>Done</Button>
              <Button onClick={() => leave(id, "withdrawn")}>Hand over</Button>
            </div>
          </Block>
        ))}
    </Stack>
  );
}
