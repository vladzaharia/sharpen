import { Button, type Score, ScoreEntry } from "@sharpen/ui";
import { useState } from "react";

export default function FinalScore() {
  const [score, setScore] = useState<Score | null>(null);
  const [saved, setSaved] = useState(false);
  return (
    <div className="stack">
      <ScoreEntry
        home={{
          name: "Ice Owls",
          colour: "#7fd6f7",
          paint: { team: "#12355f", second: "#ffffff" },
        }}
        away={{
          name: "Northshore",
          colour: "#ffc83d",
          paint: { team: "#0f6a4a", second: "#ffffff" },
        }}
        value={score}
        onChange={setScore}
        readOnly={saved}
      />
      <Button
        variant="primary"
        size="big"
        wide
        disabled={!score}
        onClick={() => setSaved(!saved)}
      >
        {saved ? "Correct" : "Save score"}
      </Button>
    </div>
  );
}
