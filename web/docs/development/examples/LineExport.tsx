import { Button, ButtonGroup, CopyButton, DownloadLink } from "@sharpen/ui";
import { useState } from "react";

const lines = {
  White: ["00 Kim Lee", "8 Max Chen", "14 Jo Cruz"],
  Blue: ["0 Bea Roy", "19 Val Fox", "23 Lou Park"],
};

export default function LineExport() {
  const [line, choose] = useState<keyof typeof lines>("White");
  const text = lines[line].join("\n");
  return (
    <div className="stack">
      <ButtonGroup label="Jersey color">
        {(["White", "Blue"] as const).map((name) => (
          <Button
            key={name}
            aria-pressed={line === name}
            onClick={() => choose(name)}
          >
            {name}
          </Button>
        ))}
      </ButtonGroup>
      <div>
        {lines[line].map((player) => (
          <p key={player}>{player}</p>
        ))}
      </div>
      <div className="actions">
        <CopyButton text={text}>Copy line</CopyButton>
        <DownloadLink text={text} filename={`${line}.txt`}>
          Download
        </DownloadLink>
      </div>
    </div>
  );
}
