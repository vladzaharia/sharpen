import { Button, ContextMenu, MenuItem } from "@sharpen/ui";
import { useState } from "react";

export default function BenchMenu() {
  const [line, move] = useState("First line");
  const [playing, skate] = useState(false);
  return (
    <div className="stack">
      <ContextMenu
        label="Line for Kim Lee"
        menu={["First line", "Second line", "Third line"].map((name) => (
          <MenuItem
            key={name}
            disabled={name === line}
            onClick={() => move(name)}
          >
            {name}
          </MenuItem>
        ))}
      >
        <Button aria-pressed={playing} onClick={() => skate(!playing)}>
          00 Kim Lee
        </Button>
      </ContextMenu>
      <p role="status">
        {line} · {playing ? "On ice" : "On bench"}
      </p>
    </div>
  );
}
