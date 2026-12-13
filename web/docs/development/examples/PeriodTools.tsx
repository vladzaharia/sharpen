import {
  Button,
  FloatingPanel,
  Menubar,
  type MenubarItem,
  MenuItem,
  Portal,
} from "@sharpen/ui";
import { useState } from "react";

export default function PeriodTools() {
  const [dock, setDock] = useState<HTMLDivElement | null>(null);
  const [period, change] = useState(1);
  const [goals, score] = useState(0);
  const trigger = <Button disabled={!dock}>Update game</Button>;
  const items: MenubarItem[] = [
    {
      id: "score",
      label: "Goals",
      menu: (
        <>
          <MenuItem onClick={() => score(goals + 1)}>Add goal</MenuItem>
          <MenuItem onClick={() => score(goals - 1)} disabled={!goals}>
            Undo goal
          </MenuItem>
        </>
      ),
    },
    {
      id: "period",
      label: "Period",
      menu: [1, 2, 3].map((number) => (
        <MenuItem
          key={number}
          disabled={period === number}
          onClick={() => change(number)}
        >
          Period {number}
        </MenuItem>
      )),
    },
  ];
  return (
    <>
      <div className="actions" ref={setDock}>
        <p role="status">
          Period {period} · {goals} {goals === 1 ? "goal" : "goals"}
        </p>
        {!dock && trigger}
      </div>
      <Portal container={dock}>
        <FloatingPanel title="Game controls" trigger={trigger}>
          <Menubar label="Score tools" items={items} />
        </FloatingPanel>
      </Portal>
    </>
  );
}
