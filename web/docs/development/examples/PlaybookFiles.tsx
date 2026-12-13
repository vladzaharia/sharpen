import { SplitPane, Tree } from "@sharpen/ui";
import { useState } from "react";

const notes = new Map([
  ["exit", "Curl low for the first pass."],
  ["entry", "Send the far wing to the net."],
  ["draw", "Tie up the centre and pull back."],
]);

export default function PlaybookFiles() {
  const [play, open] = useState("exit");
  return (
    <SplitPane
      primaryLabel="Files"
      secondaryLabel="Call"
      primary={
        <Tree
          label="Playbook"
          files
          value={play}
          onValueChange={open}
          defaultExpanded={["rush"]}
          items={[
            {
              value: "rush",
              label: "Rush",
              children: [
                { value: "exit", label: "Exit" },
                { value: "entry", label: "Entry" },
              ],
            },
            { value: "draw", label: "Draw" },
            { value: "press", label: "Press", disabled: true },
          ]}
        />
      }
      secondary={<output>{notes.get(play)}</output>}
    />
  );
}
