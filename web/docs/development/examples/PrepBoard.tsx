import { type BoardLane, Kanban } from "@sharpen/ui";
import { useState } from "react";

const initial: BoardLane[] = [
  {
    id: "todo",
    label: "To do",
    items: [
      { id: "tape", label: "Pack tape" },
      { id: "pucks", label: "Count pucks" },
    ],
  },
  {
    id: "active",
    label: "In progress",
    items: [{ id: "kits", label: "Wash jerseys", disabled: true }],
  },
  { id: "done", label: "Done", items: [] },
];

export default function PrepBoard() {
  const [lanes, move] = useState(initial);
  return <Kanban label="Equipment prep" lanes={lanes} onValueChange={move} />;
}
