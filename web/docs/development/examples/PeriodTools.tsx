import { Button, Menu, MenuItem, Portal } from "@sharpen/ui";
import { useState } from "react";

export default function PeriodTools() {
  const [dock, setDock] = useState<HTMLDivElement | null>(null);
  const [period, change] = useState(1);
  const [goals, score] = useState(0);
  const tools = (
    <Menu label="Score tools" trigger={<Button>Update game</Button>}>
      <MenuItem onClick={() => score(goals + 1)}>Add goal</MenuItem>
      <MenuItem onClick={() => score(goals - 1)} disabled={!goals}>
        Undo goal
      </MenuItem>
      {[1, 2, 3].map((number) => (
        <MenuItem
          key={number}
          disabled={period === number}
          onClick={() => change(number)}
        >
          Period {number}
        </MenuItem>
      ))}
    </Menu>
  );
  return (
    <>
      <div className="actions" ref={setDock}>
        <p role="status">
          Period {period} · {goals} {goals === 1 ? "goal" : "goals"}
        </p>
      </div>
      <Portal container={dock}>{tools}</Portal>
    </>
  );
}
