import { SortableList, type SortItem } from "@sharpen/ui";
import { useState } from "react";

const drills: SortItem[] = [
  { id: "circles", label: "Tight turns" },
  { id: "passing", label: "Give and go" },
  { id: "rush", label: "Two on one" },
  { id: "net", label: "Shootout" },
];

export default function PracticeOrder() {
  const [items, move] = useState(drills);
  return <SortableList label="Drills" items={items} onChange={move} />;
}
